export { createDefaultRegistry } from './adapters.js';
export { createCliContext, type CliContext } from './context.js';
export { buildProgram, run, splitPassthrough } from './program.js';
export { openSession, type GlobalOptions, type Session } from './session.js';
export { runInit, formatInitResult, type InitOptions, type InitResult } from './init.js';
export { runTestCommand, type TestCommandOptions, type TestCommandResult } from './test-command.js';
export {
  runGenerateCommand,
  formatGenerateResult,
  type GenerateCommandOptions,
} from './generate-command.js';
export { runDoctor, formatDoctorReport, type DoctorReport } from './doctor.js';
