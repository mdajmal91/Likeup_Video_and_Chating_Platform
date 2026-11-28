import multer from "multer";
import { getUploadLimits } from "../config/uploadLimits.js";

const allowedTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

const storage = multer.memoryStorage();
const { maxImageSize } = getUploadLimits();

const fileFilter = (req, file, callback) => {
  if (!allowedTypes.includes(file.mimetype)) {
    return callback(
      new Error("Photo posts accept JPG, PNG, WEBP and GIF images. Upload videos through resumable multipart storage.")
    );
  }

  callback(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: maxImageSize,
    files: 12,
  },
});

export default upload;
