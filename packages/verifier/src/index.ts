export {
  scanDiffForCheating,
  type ScanDiffForCheatingOptions,
} from './anti-cheat.js';

export {
  createIsolatedWorktree,
  computePathsTreeSha256,
  type CreateIsolatedWorktreeOptions,
  type IsolatedWorktree,
} from './worktree.js';

export {
  runSandboxedCheck,
  buildBwrapArgs,
  buildDockerArgs,
  detectAvailableSandboxes,
  type PreferredSandbox,
  type RunSandboxedCheckOptions,
  type RunSandboxedCheckResult,
  type SandboxAvailability,
} from './sandbox.js';

export {
  runAdversarialVerifier,
  AdversarialVerifierError,
  type AdversarialProvider,
  type AdversarialErrorCode,
  type RunAdversarialVerifierOptions,
  type AdversarialVerifierResult,
} from './adversarial.js';

export {
  autoDetectCheckCommands,
  verifyRepository,
  type VerifyCheckCommand,
  type VerifyRepositoryOptions,
  type VerifyRepositoryResult,
} from './runner.js';

export {
  parseUnifiedDiffToHunks,
  isTestFilePath,
  isFixtureOrSnapshotPath,
  isSpecFilePath,
  isProtectedPath,
  matchSimpleGlob,
  detectLanguageFromPath,
  normalizePosixPath,
} from './diff-utils.js';
