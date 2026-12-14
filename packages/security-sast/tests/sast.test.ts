import { describe, expect, it } from 'vitest';
import { analyzeFile, analyzeFrameworks, analyzeProject, sastRules } from '../src/index.js';

describe('SAST rules', () => {
  it('detects command injection, eval, sql concat and weak crypto', () => {
    const text = `
import { exec } from 'node:child_process';
import { createHash } from 'node:crypto';
export function run(req: any) {
  exec('ls ' + req.query.cmd);
  eval(req.body.code);
  db.query(\`select * from users where id = \${req.params.id}\`);
  createHash('md5');
}
`;
    const ids = analyzeFile('src/a.ts', text).map((f) => f.ruleId);
    expect(ids).toContain('sast.command-injection');
    expect(ids).toContain('sast.eval');
    expect(ids).toContain('sast.sql-concat');
    expect(ids).toContain('sast.weak-crypto');
  });

  it('detects XSS sinks and ignores secure code', () => {
    expect(
      analyzeFile(
        'x.tsx',
        'export const A = () => <div dangerouslySetInnerHTML={{__html: html}} />;',
      ).map((f) => f.ruleId),
    ).toContain('sast.xss-dangerouslySetInnerHTML');
    expect(analyzeFile('a.vue', '<div v-html="msg"></div>').map((f) => f.ruleId)).toContain(
      'sast.xss-vue-v-html',
    );
    expect(
      analyzeFile(
        'ok.ts',
        `
export function add(a: number, b: number) { return a + b; }
export function hash(input: string) { return createHash('sha256').update(input).digest('hex'); }
`,
      ),
    ).toEqual([]);
  });

  it('detects path traversal, ssrf, open redirect and redos', () => {
    const text = `
import fs from 'node:fs';
import path from 'node:path';
export function handler(req: any, res: any) {
  const name = req.query.file;
  fs.readFileSync(path.join('/data', name));
  fetch(req.query.url);
  res.redirect(req.query.next);
  const re = /(a+)+$/;
}
`;
    const ids = analyzeFile('src/b.ts', text).map((f) => f.ruleId);
    expect(ids).toContain('sast.path-traversal');
    expect(ids).toContain('sast.ssrf');
    expect(ids).toContain('sast.open-redirect');
    expect(ids).toContain('sast.redos');
  });

  it('detects prototype pollution and hard-coded JWT secrets', () => {
    const text = `
import jwt from 'jsonwebtoken';
export function merge(req: any) {
  Object.assign({}, req.body);
  jwt.sign({ sub: '1' }, 'super-secret-value');
}
`;
    const ids = analyzeFile('src/c.ts', text).map((f) => f.ruleId);
    expect(ids).toContain('sast.prototype-pollution');
    expect(ids).toContain('sast.hardcoded-jwt-secret');
  });

  it('has unique rule ids', () => {
    expect(new Set(sastRules.map((r) => r.id)).size).toBe(sastRules.length);
  });

  it('detects nosql, innerHTML, logs, uploads, deserialization and client secrets', () => {
    expect(
      analyzeFile(
        'db.ts',
        `export function q(req: any, Users: any) { return Users.find(req.body); }`,
      ).map((f) => f.ruleId),
    ).toContain('sast.nosql-injection');
    expect(
      analyzeFile(
        'dom.ts',
        `export function paint(el: any, html: string) { el.innerHTML = html; }`,
      ).map((f) => f.ruleId),
    ).toContain('sast.xss-innerhtml');
    expect(
      analyzeFile(
        'log.ts',
        `export function login(password: string) { console.log(password); }`,
      ).map((f) => f.ruleId),
    ).toContain('sast.sensitive-log');
    expect(
      analyzeFile('up.ts', `import multer from 'multer'; export const upload = multer();`).map(
        (f) => f.ruleId,
      ),
    ).toContain('sast.file-upload');
    expect(
      analyzeFile(
        'ser.ts',
        `import serialize from 'node-serialize'; export const x = serialize.unserialize(input);`,
      ).map((f) => f.ruleId),
    ).toContain('sast.unsafe-deserialization');
    expect(
      analyzeFrameworks('env.ts', `export const key = process.env.NEXT_PUBLIC_API_SECRET;`, [
        'next',
      ]).map((f) => f.ruleId),
    ).toContain('sast.client-secret');
  });

  it('does not flag parameterized SQL or execFile with a literal command', () => {
    const ids = analyzeFile(
      'ok-sql.ts',
      `
export function load(db: any, id: string) {
  return db.query('select * from users where id = $1', [id]);
}
export function list() {
  return execFile('ls', ['-la']);
}
`,
    ).map((f) => f.ruleId);
    expect(ids).not.toContain('sast.sql-concat');
    expect(ids).not.toContain('sast.command-injection');
  });

  it('follows tainted arguments across files and workspace packages', () => {
    const findings = analyzeProject(
      new Map([
        [
          'packages/lib/src/index.ts',
          `import { exec } from 'node:child_process';
export function run(cmd: string) { exec(cmd); }
`,
        ],
        [
          'src/handler.ts',
          `import { run } from '@app/lib';
export function handle(req: any) { run(req.query.cmd); }
`,
        ],
      ]),
      { workspaces: [{ name: '@app/lib', dir: 'packages/lib' }] },
    );
    expect(findings.map((finding) => finding.ruleId)).toContain('sast.command-injection');
    expect(findings[0]?.evidence.trace?.some((step) => step.file.includes('packages/lib'))).toBe(
      true,
    );
  });

  it('follows barrel re-exports and local helper hops', () => {
    const findings = analyzeProject(
      new Map([
        [
          'src/run.ts',
          `import { exec } from 'node:child_process';
export function inner(value: string) { exec(value); }
export function outer(value: string) { inner(value); }
`,
        ],
        ['src/index.ts', `export { outer } from './run.js';`],
        [
          'src/app.ts',
          `import { outer } from './index.js';
export function handle(req: any) { outer(req.query.cmd); }
`,
        ],
      ]),
    );
    expect(findings.map((finding) => finding.ruleId)).toContain('sast.command-injection');
  });
});
