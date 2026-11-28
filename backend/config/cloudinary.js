import "dotenv/config";
import { v2 as cloudinary } from "cloudinary";

const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
const missingCredentials = [
  !cloudName && "CLOUDINARY_CLOUD_NAME",
  !apiKey && "CLOUDINARY_API_KEY",
  !apiSecret && "CLOUDINARY_API_SECRET",
].filter(Boolean);

export const isCloudinaryConfigured = missingCredentials.length === 0;

if (cloudName && /\s/.test(cloudName)) {
  throw new Error(
    "CLOUDINARY_CLOUD_NAME must be the Cloudinary cloud identifier, not an account display name."
  );
}

if (isCloudinaryConfigured) {
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
}

export default cloudinary;
