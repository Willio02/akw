import { verifyGmailConnection } from "../server/reviewMail";

const result = await verifyGmailConnection();

if (result.ok) {
  console.log("Gmail prêt");
} else {
  console.log(`Gmail échec ${result.errorCode ?? "unknown"}`);
  process.exitCode = 1;
}
