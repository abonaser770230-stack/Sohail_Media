import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { registerRoutes } from './src/server/routes.ts';
import { escalateUnacceptedOrders } from './src/server/notifications.ts';
import { startDailyBackupScheduler } from './src/server/backupService.ts';
import { ensureSupabaseSchemaOnStartup, getSupabaseConfigStatus } from './src/server/supabaseClient.ts';
import {
  ensureAllSafeSchemaColumns,
  ensureCoreTablesExist,
  ensureOrdersClientRequestIdColumnSafe,
} from './src/server/dbBootstrap.ts';
import { ensureFixedSuperAdminRecord } from './src/server/securityService.ts';
import { ensureDemoTrackBurgerStore } from './src/server/seed.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { SUPER_ADMIN_EMAILS } from './src/shared/whatsappConfig.ts';

dotenv.config();
getSupabaseConfigStatus();

const PORT = 3000;
const isProd = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true }));

  // Serve compressed WebP uploads safely
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir, {
    maxAge: '7d',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }));

  // Register all API & Webhook routes
  registerRoutes(app);

  // [TEMPORARY] Firebase Admin-authenticated single-file download for exact r1 archive only.
  // Remove this block immediately after download confirmation.
  const TEMP_R1_ARCHIVE_PATH = path.resolve(
    process.cwd(),
    'releases',
    'snookita-suhail-staging-ready-2026-12-26.zip',
  );
  const TEMP_R1_FILENAME = 'snookita-suhail-staging-ready-2026-12-26.zip';
  const TEMP_R1_SHA256 = '6d6d22e5626474f0b0524f323ef3b9b50f6f13d9fd5c7072360ccdab50765aca';

  // Block direct access to /releases so Vite dev middleware cannot serve archives without auth
  app.use('/releases', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({ error: 'الوصول المباشر إلى مجلد releases محظور.' });
  });

  app.get('/api/temp-admin-download-r1', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    if (Object.keys(req.query).length > 0) {
      res.status(400).json({ error: 'لا يُقبل أي معامل في هذا المسار.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'مطلوب تسجيل دخول إداري (Bearer Firebase ID Token).' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'رمز Firebase ID Token فارغ.' });
      return;
    }

    let decoded: { email?: string; email_verified?: boolean };
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل التحقق من رمز Firebase';
      res.status(401).json({ error: `فشل التحقق من رمز Firebase: ${msg}` });
      return;
    }

    const email = String(decoded.email || '').trim().toLowerCase();
    const isAdminEmail =
      decoded.email_verified === true &&
      (SUPER_ADMIN_EMAILS as readonly string[]).includes(email);

    if (!isAdminEmail) {
      res.status(403).json({
        error: 'غير مصرح: هذا الحساب ليس ضمن حسابات الإدارة العليا الموثقة.',
      });
      return;
    }

    if (!fs.existsSync(TEMP_R1_ARCHIVE_PATH)) {
      res.status(404).json({ error: 'الأرشيف r1 غير موجود على الخادم.' });
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(TEMP_R1_ARCHIVE_PATH);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة بيانات الملف';
      res.status(500).json({ error: msg });
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${TEMP_R1_FILENAME}"`);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Archive-SHA256', TEMP_R1_SHA256);

    const stream = fs.createReadStream(TEMP_R1_ARCHIVE_PATH);
    stream.on('error', (err) => {
      console.error('Temp r1 download stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'فشل بث الأرشيف r1.' });
      } else {
        res.destroy(err);
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  });

  app.get('/temp-download-r1', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    let publicFbConfig: Record<string, string> = {};
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, string>;
      publicFbConfig = {
        apiKey: String(raw['apiKey'] || ''),
        authDomain: String(raw['authDomain'] || ''),
        projectId: String(raw['projectId'] || ''),
        appId: String(raw['appId'] || ''),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة إعدادات Firebase';
      res.status(500).type('text/plain; charset=utf-8').send(`Firebase config error: ${msg}`);
      return;
    }

    const safeConfigJson = JSON.stringify(publicFbConfig).replace(/</g, '\\u003c');
    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>تنزيل الأرشيف المرجعي r1 (محمي)</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#F0F2F5;color:#111B21;margin:0;padding:20px}
    .card{max-width:480px;margin:24px auto;background:#fff;border:1px solid #DCE3E8;border-radius:16px;padding:22px;box-shadow:0 2px 12px rgba(0,0,0,.05)}
    h1{margin:0 0 8px;font-size:19px;color:#075E54}
    .meta{background:#F8FAFB;border:1px solid #E6ECEF;border-radius:12px;padding:12px;font-size:12px;line-height:1.8;word-break:break-all;margin:14px 0}
    button{width:100%;min-height:46px;border:none;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;margin-top:8px}
    .primary{background:#075E54;color:#fff}
    .accent{background:#25D366;color:#054640}
    .ghost{background:#F0F2F5;color:#075E54;border:1px solid #DCE3E8}
    button:disabled{opacity:.55;cursor:not-allowed}
    .status{margin-top:14px;padding:11px;border-radius:10px;font-size:13px;line-height:1.6;display:none}
    .err{display:block;background:#FEF2F2;border:1px solid #FCA5A5;color:#991B1B}
    .ok{display:block;background:#E7F8EE;border:1px solid #86EFAC;color:#065F46}
    .info{display:block;background:#EFF6FF;border:1px solid #93C5FD;color:#1E40AF}
    .bar{height:8px;background:#E6ECEF;border-radius:99px;overflow:hidden;margin-top:10px;display:none}
    .bar>div{height:100%;width:0%;background:#25D366;transition:width .15s}
  </style>
  <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>
  <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"></script>
</head>
<body>
  <div class="card">
    <h1>تنزيل الأرشيف المرجعي r1 (مسار مؤقت محمي)</h1>
    <div style="font-size:13px;color:#54656F">يتطلب مصادقة Firebase بحساب إدارة عليا موثق. لا يُفتح مجلد releases للعامة.</div>
    <div class="meta">
      <div><strong>الملف:</strong> ${TEMP_R1_FILENAME}</div>
      <div><strong>الحجم المتوقع:</strong> 10,274,326 بايت (~10.27 MB)</div>
      <div><strong>SHA-256:</strong> <span dir="ltr">${TEMP_R1_SHA256}</span></div>
    </div>
    <div id="userBox" style="font-size:13px;margin-bottom:10px;color:#075E54;display:none"></div>
    <button id="loginBtn" class="primary">تسجيل الدخول عبر Google (Firebase)</button>
    <button id="loginRedirectBtn" class="ghost" style="display:none">محاولة تسجيل الدخول بإعادة التوجيه</button>
    <button id="dlBtn" class="accent" style="display:none">تنزيل الملف الأصلي r1</button>
    <button id="logoutBtn" class="ghost" style="display:none">تسجيل الخروج</button>
    <div id="bar" class="bar"><div id="barFill"></div></div>
    <div id="status" class="status"></div>
  </div>
  <script>
    (function () {
      var statusEl = document.getElementById('status');
      var userBox = document.getElementById('userBox');
      var loginBtn = document.getElementById('loginBtn');
      var loginRedirectBtn = document.getElementById('loginRedirectBtn');
      var dlBtn = document.getElementById('dlBtn');
      var logoutBtn = document.getElementById('logoutBtn');
      var bar = document.getElementById('bar');
      var barFill = document.getElementById('barFill');

      function show(type, text) {
        statusEl.className = 'status ' + type;
        statusEl.textContent = text;
      }

      if (!window.firebase || !firebase.auth) {
        show('err', 'تعذر تحميل مكتبة Firebase Auth من CDN (gstatic.com).');
        loginBtn.disabled = true;
        return;
      }

      var cfg = ${safeConfigJson};
      if (!cfg.apiKey || !cfg.projectId || !cfg.authDomain) {
        show('err', 'إعدادات Firebase غير مكتملة على الخادم.');
        loginBtn.disabled = true;
        return;
      }

      if (!firebase.apps.length) firebase.initializeApp(cfg);
      var auth = firebase.auth();
      var provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      auth.getRedirectResult().catch(function (err) {
        show('err', 'فشل تسجيل الدخول بإعادة التوجيه: ' + (err.code || '') + ' ' + (err.message || String(err)));
      });

      auth.onAuthStateChanged(function (user) {
        if (user) {
          userBox.style.display = 'block';
          userBox.textContent = 'الحساب الحالي: ' + (user.email || user.uid) + (user.emailVerified ? ' (موثق)' : ' (غير موثق)');
          loginBtn.style.display = 'none';
          loginRedirectBtn.style.display = 'none';
          dlBtn.style.display = 'block';
          logoutBtn.style.display = 'block';
          show('info', 'جاهز. اضغط «تنزيل الملف الأصلي r1» لبدء التحقق والتنزيل.');
        } else {
          userBox.style.display = 'none';
          loginBtn.style.display = 'block';
          dlBtn.style.display = 'none';
          logoutBtn.style.display = 'none';
          bar.style.display = 'none';
        }
      });

      loginBtn.addEventListener('click', function () {
        loginBtn.disabled = true;
        show('info', 'جارٍ فتح نافذة تسجيل الدخول عبر Google...');
        auth.signInWithPopup(provider).then(function () {
          loginBtn.disabled = false;
        }).catch(function (err) {
          loginBtn.disabled = false;
          var code = (err && err.code) || 'unknown';
          show('err', 'فشل تسجيل الدخول: ' + code + ' — ' + ((err && err.message) || String(err)));
          if (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user' || code === 'auth/operation-not-supported-in-this-environment') {
            loginRedirectBtn.style.display = 'block';
          }
        });
      });

      loginRedirectBtn.addEventListener('click', function () {
        loginRedirectBtn.disabled = true;
        show('info', 'جارٍ التحويل لتسجيل الدخول عبر Google...');
        auth.signInWithRedirect(provider).catch(function (err) {
          loginRedirectBtn.disabled = false;
          show('err', 'فشل التحويل: ' + ((err && err.code) || '') + ' ' + ((err && err.message) || String(err)));
        });
      });

      logoutBtn.addEventListener('click', function () {
        auth.signOut().then(function () { show('info', 'تم تسجيل الخروج.'); });
      });

      dlBtn.addEventListener('click', async function () {
        var user = auth.currentUser;
        if (!user) { show('err', 'يرجى تسجيل الدخول أولاً.'); return; }
        dlBtn.disabled = true;
        bar.style.display = 'block';
        barFill.style.width = '0%';
        show('info', 'جارٍ التحقق من الصلاحية وبدء التنزيل...');
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 180000);
        try {
          var token = await user.getIdToken(true);
          var resp = await fetch('/api/temp-admin-download-r1', {
            method: 'GET',
            headers: { Authorization: 'Bearer ' + token },
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!resp.ok) {
            var errBody = await resp.json().catch(function () { return {}; });
            throw new Error('HTTP ' + resp.status + ': ' + (errBody.error || resp.statusText));
          }
          var total = Number(resp.headers.get('Content-Length') || 0);
          var shaHeader = resp.headers.get('X-Archive-SHA256') || '';
          var blob;
          if (resp.body && resp.body.getReader) {
            var reader = resp.body.getReader();
            var chunks = [];
            var received = 0;
            while (true) {
              var part = await reader.read();
              if (part.done) break;
              chunks.push(part.value);
              received += part.value.byteLength;
              if (total > 0) {
                var pct = Math.min(100, Math.round((received / total) * 100));
                barFill.style.width = pct + '%';
                show('info', 'جارٍ التنزيل: ' + pct + '% (' + received.toLocaleString('en-US') + ' / ' + total.toLocaleString('en-US') + ' بايت)');
              }
            }
            blob = new Blob(chunks, { type: 'application/zip' });
          } else {
            blob = await resp.blob();
          }
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = '${TEMP_R1_FILENAME}';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
          }, 2000);
          barFill.style.width = '100%';
          show('ok', 'تم استلام الملف بنجاح (' + blob.size.toLocaleString('en-US') + ' بايت). SHA-256 المرجعي: ' + shaHeader);
        } catch (err) {
          show('err', 'تعذر التنزيل: ' + (err && err.name === 'AbortError' ? 'انتهت المهلة.' : ((err && err.message) || String(err))));
        } finally {
          clearTimeout(timer);
          dlBtn.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>`;
    res.type('text/html; charset=utf-8').send(html);
  });
  // [END TEMPORARY]


  // Serve PWA service worker and registration files directly as JavaScript (preventing HTML fallback and Unexpected token '<')
  app.get(['/sw.js', '/registerSW.js'], (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    const filename = req.path.replace(/^\//, '');
    const distFile = path.resolve(process.cwd(), 'dist', filename);
    const publicFile = path.resolve(process.cwd(), 'public', filename);
    if (fs.existsSync(distFile)) {
      return res.sendFile(distFile);
    }
    if (fs.existsSync(publicFile)) {
      return res.sendFile(publicFile);
    }
    if (filename === 'registerSW.js') {
      return res.send('if ("serviceWorker" in navigator) { /* ready */ }\n');
    }
    return res.send('self.addEventListener("install", () => self.skipWaiting());\nself.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));\n');
  });

  // Serve PWA manifest directly as JSON
  app.get('/manifest.webmanifest', (_req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    const distFile = path.resolve(process.cwd(), 'dist', 'manifest.webmanifest');
    const publicFile = path.resolve(process.cwd(), 'public', 'manifest.webmanifest');
    if (fs.existsSync(distFile)) return res.sendFile(distFile);
    if (fs.existsSync(publicFile)) return res.sendFile(publicFile);
    res.status(404).end();
  });

  // Prevent missing static assets (.js, .css, etc.) from falling back to index.html (which causes "Unexpected token '<'")
  app.use((req, res, next) => {
    if (/\.(js|mjs|cjs|css|json|map|wasm)$/.test(req.path)) {
      const publicPath = path.resolve(process.cwd(), 'public', req.path.replace(/^\//, ''));
      if (fs.existsSync(publicPath)) {
        return res.sendFile(publicPath);
      }
      const distPath = path.resolve(process.cwd(), 'dist', req.path.replace(/^\//, ''));
      if (fs.existsSync(distPath)) {
        return res.sendFile(distPath);
      }
      res.status(404).type('text/plain').send(`Not found: ${req.path}`);
      return;
    }
    next();
  });

  // Vite dev middleware or static production build
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1d' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Background 5-minute unaccepted order SMS/Call escalation job
  let escalationRunning = false;
  setInterval(async () => {
    if (escalationRunning) return;
    escalationRunning = true;
    try {
      await escalateUnacceptedOrders();
    } catch (err) {
      console.error('Background escalation loop error:', err);
    } finally {
      escalationRunning = false;
    }
  }, 30000);

  // Start automated daily database backup at 02:00 AM
  startDailyBackupScheduler();

  // Bind HTTP listener immediately so Cloud Run health checks and /api/me never hit 503 during cold start
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Snookita Media server listening on http://0.0.0.0:${PORT}`);
  });

  // Check/auto-create Supabase tables (users, stores, otp_challenges) in background if direct DB URI is set
  void ensureSupabaseSchemaOnStartup().then((res) => {
    if (res.status !== 'applied') {
      console.warn(`Supabase startup check (${res.status}): ${res.detail}`);
    }
  });

  // Ensure core SQL tables (including public.merchant_accounts) and demo store in background (never blocks listen or deletes data)
  void (async () => {
    try {
      await ensureCoreTablesExist();
      await ensureAllSafeSchemaColumns();
      await ensureOrdersClientRequestIdColumnSafe();
      await ensureFixedSuperAdminRecord();
      await ensureDemoTrackBurgerStore();
    } catch (err) {
      console.error('Database startup initialization warning:', err);
    }
  })();
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
