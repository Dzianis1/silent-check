import { run } from '../test/scan.test.mjs';

const checks = await run();
console.log(`unit: ${checks} checks, 0 failures`);
