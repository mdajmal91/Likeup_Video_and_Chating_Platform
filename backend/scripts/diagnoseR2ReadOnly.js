import "dotenv/config";
import { GetBucketCorsCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { getR2Client, getR2Config } from "../config/r2.js";

function providerDetails(error) {
  return {
    code: error?.Code || error?.code || error?.name || "UnknownError",
    httpStatus: error?.$metadata?.httpStatusCode || null,
    requestId: error?.$metadata?.requestId || "",
  };
}

async function main() {
  let config;
  try {
    config = getR2Config();
  } catch (error) {
    console.log(JSON.stringify({ configurationLoaded: false, message: error.message }));
    process.exitCode = 1;
    return;
  }

  const client = getR2Client();
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucketName }));
  } catch (error) {
    console.log(JSON.stringify({ configurationLoaded: true, bucketReached: false, ...providerDetails(error) }));
    process.exitCode = 1;
    return;
  }

  try {
    const response = await client.send(new GetBucketCorsCommand({ Bucket: config.bucketName }));
    const rules = response.CORSRules || [];
    console.log(JSON.stringify({
      configurationLoaded: true,
      bucketReached: true,
      corsConfigured: rules.length > 0,
      corsRuleCount: rules.length,
      allowsPut: rules.some((rule) => (rule.AllowedMethods || []).includes("PUT")),
      exposesETag: rules.some((rule) => (rule.ExposeHeaders || []).some((header) => header.toLowerCase() === "etag")),
    }));
  } catch (error) {
    console.log(JSON.stringify({ configurationLoaded: true, bucketReached: true, corsConfigured: false, corsError: providerDetails(error) }));
    process.exitCode = 1;
  }
}

void main().catch((error) => {
  console.log(JSON.stringify({ diagnosticFailed: true, ...providerDetails(error) }));
  process.exitCode = 1;
});
