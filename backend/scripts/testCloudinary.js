import "dotenv/config";

const testCloudinary = async () => {
  try {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    if (!cloudName || /\s/.test(cloudName)) {
      throw new Error(
        "Set CLOUDINARY_CLOUD_NAME to the cloud identifier from Cloudinary Console (not the account display name)."
      );
    }

    const { default: cloudinary } = await import("../config/cloudinary.js");
    const result = await cloudinary.api.ping();

    console.log("Cloudinary Connected Successfully!");
    console.log("Cloudinary Status:", result.status);
  } catch (error) {
    const message = error?.error?.message || error?.message || String(error);
    console.error("Cloudinary Connection Failed:", message);

    if (message.toLowerCase().includes("cloud_name mismatch")) {
      console.error(
        "Check that CLOUDINARY_CLOUD_NAME belongs to the same Cloudinary account as the API key and API secret."
      );
    }

    process.exitCode = 1;
  }
};

testCloudinary();