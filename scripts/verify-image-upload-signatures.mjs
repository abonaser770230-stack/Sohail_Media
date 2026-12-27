import fs from 'node:fs';
import assert from 'node:assert/strict';

const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const server = fs.readFileSync('server.ts', 'utf8');
const receipt = routes.slice(routes.indexOf("app.post('/api/store/:identifier/upload-receipt'"), routes.indexOf("app.post('/api/store/:identifier/orders'"));
const webp = routes.slice(routes.indexOf("app.post('/api/merchant/store/:storeId/upload-webp'"), routes.indexOf("app.post('/api/merchant/store/:storeId/expenses'"));
const check = (name, condition) => { assert.ok(condition, name); console.log(`PASS ${name}`); };
check('PNG upload validates the PNG signature', routes.includes("buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))"));
check('JPEG upload validates the JPEG signature', routes.includes('buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff'));
check('WebP upload validates RIFF and WEBP markers', routes.includes("buffer.toString('ascii', 0, 4) === 'RIFF'") && routes.includes("buffer.toString('ascii', 8, 12) === 'WEBP'"));
check('receipt upload validates bytes against declared format before writing', receipt.includes('hasValidImageSignature(buf, format)') && receipt.indexOf('hasValidImageSignature(buf, format)') < receipt.indexOf('fs.writeFileSync(target, buf)'));
check('main WebP upload validates bytes before writing', webp.includes("hasValidImageSignature(mainBuf, 'webp')") && webp.indexOf("hasValidImageSignature(mainBuf, 'webp')") < webp.indexOf('fs.writeFileSync(mainTarget, mainBuf)'));
check('thumbnail WebP upload validates bytes before writing', webp.includes("hasValidImageSignature(thumbBuf, 'webp')") && webp.indexOf("hasValidImageSignature(thumbBuf, 'webp')") < webp.indexOf('fs.writeFileSync(thumbTarget, thumbBuf)'));
check('existing upload size limits remain enforced', receipt.includes('350 * 1024') && webp.includes('220 * 1024') && webp.includes('60 * 1024'));
check('uploaded files are served with nosniff protection', server.includes("res.setHeader('X-Content-Type-Options', 'nosniff')"));
console.log('Image upload signature checks: 8/8 passed');
