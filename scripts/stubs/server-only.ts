// Test-only stub for the "server-only" marker package.
// Next.js resolves "server-only" internally at build time; plain tsx does not, so AI unit tests
// map it here via scripts/tsconfig.ai-tests.json. Never import this file from app code.
export {};
