// Isolate the browser harness and QA_REPORTS per attempt. Exit 2 is not feedback.
import { probe } from '../../qa/probe.mjs';

try {
  const report = await probe(process.argv[3], process.argv[2]);
  const pass = report.failures.length === 0;
  console.log(JSON.stringify({ ...report, pass }));
  process.exitCode = pass ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
