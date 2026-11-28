import {
  buildNativeApproval,
  buildNativeSettings,
  isGuiExecutable,
  loadedNativeDigest,
} from "../dist/native-build.js";

const approval = buildNativeApproval();
if (approval !== null && !isGuiExecutable(approval)) {
  console.error(`Prepared executable failed GUI validation: ${approval}`);
  process.exit(1);
}
const settings = buildNativeSettings();
if (settings !== null && !isGuiExecutable(settings)) {
  console.error(`Prepared settings executable failed GUI validation: ${settings}`);
  process.exit(1);
}
if (approval === null) {
  console.log(`No native helper on ${process.platform}; broker runs headless-capable.`);
} else {
  console.log(`Native helpers ready: ${approval} + ${settings} (${loadedNativeDigest()})`);
}
