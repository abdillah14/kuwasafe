import { afterAll, describe, expect, it } from 'vitest';
import { createTempProject, runCli } from '../helpers/project.js';

const fixtures = {
  node: createTempProject({
    'package.json': { name: 'node-sec', type: 'module' },
    'src/run.ts': `import { exec } from 'node:child_process';
export function run(req: { query: { cmd: string } }) { exec('ls ' + req.query.cmd); }
`,
  }),
  express: createTempProject({
    'package.json': { name: 'ex-sec', dependencies: { express: '5.0.0' } },
    'src/app.ts': `import express from 'express';
const app = express();
app.use(express.json());
app.get('/file', (req, res) => { res.sendFile(req.query.path); });
`,
  }),
  nest: createTempProject({
    'package.json': {
      name: 'nest-sec',
      dependencies: { '@nestjs/common': '11.0.0', '@nestjs/core': '11.0.0' },
    },
    'src/users.controller.ts': `import { Controller, Post } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @Post()
  create() { return true; }
}
`,
  }),
  react: createTempProject({
    'package.json': { name: 'react-sec', dependencies: { react: '19.0.0' } },
    'src/View.tsx': `export function View({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
`,
  }),
  vue: createTempProject({
    'package.json': { name: 'vue-sec', dependencies: { vue: '3.5.0' } },
    'src/View.vue': `<template><div v-html="msg"></div></template>
`,
  }),
  next: createTempProject({
    'package.json': { name: 'next-sec', dependencies: { next: '15.0.0', react: '19.0.0' } },
    'src/secret.ts': `export const leaked = process.env.NEXT_PUBLIC_API_SECRET;
`,
  }),
};

afterAll(() => {
  for (const project of Object.values(fixtures)) project.cleanup();
});

describe('framework security fixtures', () => {
  it('finds the expected rule in each framework fixture', async () => {
    const expected: Record<keyof typeof fixtures, string> = {
      node: 'sast.command-injection',
      express: 'sast.unbounded-body',
      nest: 'auth.nest-unguarded-mutation',
      react: 'sast.xss-dangerouslySetInnerHTML',
      vue: 'sast.xss-vue-v-html',
      next: 'sast.client-secret',
    };
    for (const [name, project] of Object.entries(fixtures) as Array<
      [keyof typeof fixtures, (typeof fixtures)['node']]
    >) {
      const result = await runCli(
        ['security', 'scan', '--offline', '--json', '--quiet'],
        project.dir,
      );
      const report = JSON.parse(result.stdout) as { findings: Array<{ ruleId: string }> };
      expect(
        report.findings.map((finding) => finding.ruleId),
        name,
      ).toContain(expected[name]);
    }
  }, 180_000);
});
