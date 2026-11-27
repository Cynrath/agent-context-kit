import { buildNativeApproval, isGuiExecutable, loadedNativeDigest } from "../dist/native-build.js";

const exe = buildNativeApproval();
if (exe !== null && !isGuiExecutable(exe)) {
  console.error(`Prepared executable failed GUI validation: ${exe}`);
  process.exit(1);
}
if (exe === null) {
  console.log(`No native helper on ${process.platform}; broker runs headless-capable.`);
} else {
  console.log(`Native helper ready: ${exe} (${loadedNativeDigest()})`);
}
