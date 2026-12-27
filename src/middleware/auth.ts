import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db, pool } from '../db/index.ts';
import { users, storeAdmins } from '../db/schema.ts';
import { verifySessionToken, type MerchantSessionPayload } from '../server/securityService.ts';
import { SUPER_ADMIN_EMAILS } from '../shared/whatsappConfig.ts';

export interface AuthUserRecord {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: AuthUserRecord;
  merchantSession?: MerchantSessionPayload;
}

export async function syncUserRecord(decoded: DecodedIdToken): Promise<AuthUserRecord> {
  const email = (decoded.email || '').toLowerCase();
  const isDevAdmin = decoded.email_verified === true && (SUPER_ADMIN_EMAILS as readonly string[]).includes(email);
  const displayName = decoded.name || email.split('@')[0] || 'مستخدم Snookita Media';

  const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);

  if (existing.length > 0) {
    const row = existing[0];
    if (isDevAdmin && row.role !== 'admin') {
      const updated = await db
        .update(users)
        .set({ role: 'admin', email, name: displayName })
        .where(eq(users.id, row.id))
        .returning();
      return {
        id: updated[0].id,
        uid: updated[0].uid,
        email: updated[0].email,
        name: updated[0].name || '',
        role: updated[0].role,
      };
    }
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      name: row.name || '',
      role: row.role,
    };
  }

  let initialRole = isDevAdmin ? 'admin' : 'customer';
  if (!isDevAdmin && email) {
    const assigned = await db
      .select()
      .from(storeAdmins)
      .where(and(eq(storeAdmins.email, email), eq(storeAdmins.role, 'owner')))
      .limit(1);
    if (assigned.length > 0) {
      initialRole = 'merchant';
    }
  }

  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email,
      name: displayName,
      role: initialRole,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email, name: displayName },
    })
    .returning();

  const u = inserted[0];
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    name: u.name || '',
    role: u.role,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'غير مصرح: يرجى تسجيل الدخول أولاً' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'غير مصرح: رمز التحقق مفقود' });
    return;
  }

  if (token.startsWith('ws.')) {
    const session = verifySessionToken(token);
    if (!session) {
      res.status(401).json({ error: 'انتهت الجلسة أو رمز التحقق غير صالح' });
      return;
    }

    if (session.role === 'super_admin') {
      try {
        const adminRes = await pool.query<{
          id: number;
          role: string;
          approval_status: string;
          is_active: boolean;
        }>(
          `SELECT id, role, approval_status, is_active FROM public.merchant_accounts WHERE id = $1 LIMIT 1`,
          [session.accountId],
        );
        const admin = adminRes.rows[0];
        if (!admin || admin.role !== 'super_admin' || !admin.is_active || admin.approval_status !== 'approved') {
          res.status(401).json({ error: 'حساب المدير الرئيسي غير مفعل أو لم يعد مخولاً' });
          return;
        }
        req.merchantSession = { ...session, approvalStatus: admin.approval_status };
        req.dbUser = {
          id: Number(admin.id),
          uid: `account:${Number(admin.id)}`,
          email: session.username || '',
          name: session.name || 'Snookita Media',
          role: 'admin',
        };
        next();
        return;
      } catch (err) {
        console.error('Super Admin live authorization check failed:', err);
        res.status(503).json({ error: 'تعذر التحقق من صلاحية المدير الرئيسي حالياً' });
        return;
      }
    }

    try {
      const regRes = await pool.query<{ tbl: string | null }>(
        `SELECT to_regclass('public.merchant_accounts') AS tbl`,
      );
      const hasMerchantAccounts = Boolean(regRes.rows?.[0]?.tbl);
      const tableName = hasMerchantAccounts ? 'merchant_accounts' : 'users';
      const colsRes = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const cols = new Set<string>(colsRes.rows.map((r) => r.column_name));

      if (cols.has('id')) {
        const pick = ['id', 'name', 'email', 'username', 'role', 'approval_status', 'is_active', 'store_id'].filter((c) =>
          cols.has(c),
        );
        const accRes = await pool.query<Record<string, unknown>>(
          `SELECT ${pick.join(', ')} FROM public.${tableName} WHERE id = $1 LIMIT 1`,
          [session.accountId],
        );
        const acc = accRes.rows?.[0];
        if (acc) {
          const isActive = acc.is_active !== undefined && acc.is_active !== null ? Boolean(acc.is_active) : true;
          const approvalStatus = acc.approval_status ? String(acc.approval_status) : (session.approvalStatus || 'pending');
          if (!isActive || approvalStatus === 'suspended' || approvalStatus === 'rejected') {
            res.status(401).json({ error: 'الحساب موقوف أو غير مفعل' });
            return;
          }
          const roleStr = acc.role ? String(acc.role) : session.role;
          if (roleStr !== 'owner') {
            res.status(401).json({ error: 'هذا الحساب لم يعد حساب مالك متجر صالحاً' });
            return;
          }
          if (session.role !== 'owner') {
            res.status(401).json({ error: 'دور الجلسة غير صالح' });
            return;
          }
          req.merchantSession = {
            ...session,
            storeId: acc.store_id !== undefined && acc.store_id !== null ? Number(acc.store_id) : session.storeId,
            approvalStatus,
          };
          req.dbUser = {
            id: Number(acc.id),
            uid: `account:${Number(acc.id)}`,
            email: String(acc.email || acc.username || session.username || ''),
            name: String(acc.name || acc.username || session.name || ''),
            role: 'merchant',
          };
          next();
          return;
        }
      }
    } catch (authDbErr) {
      // A signed session proves token integrity, not that the account is still
      // active. If the database cannot confirm current authorization, fail
      // closed rather than allowing a potentially suspended/deleted account.
      console.error('requireAuth database authorization check failed:', authDbErr);
      res.status(503).json({ error: 'تعذر التحقق من حالة الحساب حالياً؛ حاول مرة أخرى' });
      return;
    }

    // Never accept a merchant session when its account row cannot be found.
    // This also makes account deletion/revocation effective before token expiry.
    res.status(401).json({ error: 'الحساب المرتبط بالجلسة غير موجود أو لم يعد مخولاً' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.dbUser = await syncUserRecord(decoded);
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'غير مصرح: انتهت الجلسة أو الرمز غير صالح' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const isSuperSession = req.merchantSession?.role === 'super_admin';
  const isFirebaseAdmin = req.dbUser?.role === 'admin' && !req.merchantSession && req.user?.email_verified === true;
  if (!isSuperSession && !isFirebaseAdmin) {
    res.status(403).json({ error: 'غير مصرح: هذه الصلاحية للأدمن الرئيسي فقط 🚫' });
    return;
  }
  next();
};
