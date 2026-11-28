import { StorageService } from "../services/StorageService.js";

export function storeMediaBuffer(file, folder, resourceType) {
  return StorageService.upload(file, folder, resourceType);
}

export function deleteStoredMedia(media) {
  return StorageService.delete(media);
}

export default storeMediaBuffer;
