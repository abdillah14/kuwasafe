# Examples

Each folder is a small, real project **without tests** (except `jest-example`, which has an existing Jest
setup). They are the fixtures for `npm run test:e2e`, which copies a project to a temporary directory,
installs its dependencies and the packed `kuwasafe-js` tarball, and runs `detect`, `init`, `doctor`,
`generate`, `test`, `coverage` and `report`.

| Example           | Stack                                      |
| ----------------- | ------------------------------------------ |
| `node-ts-example` | TypeScript library (utilities, classes)    |
| `node-js-example` | JavaScript (ESM) library                   |
| `jest-example`    | TypeScript project with Jest and `ts-jest` |
| `express-example` | Express 5 API in TypeScript                |
| `react-example`   | React 19 + Vite + TypeScript               |
| `react18-example` | React 18 + Vite + TypeScript               |
| `vue-example`     | Vue 3 + Pinia + Vue Router + Vite          |
| `next-example`    | Next.js 16 App Router                      |
| `nest-example`    | NestJS 11 API                              |

Try one by hand:

```bash
cp -r examples/react-example /tmp/react-demo && cd /tmp/react-demo
npm install
npm install --save-dev kuwasafe-js        # or the tarball from `npm pack -w kuwasafe-js`
npx kuwasafe init --yes
npx kuwasafe generate src
npx kuwasafe test --coverage
npx kuwasafe report
```

Run the end-to-end suite (needs network access):

```bash
npm run test:e2e                      # all examples
npm run test:e2e -- vue-example       # one example
npm run test:e2e -- --keep            # keep the temp workspaces for inspection
```
