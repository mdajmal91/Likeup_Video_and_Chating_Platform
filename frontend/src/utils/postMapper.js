import { normalizeContent } from "./contentStorage";
import { getVideoPosterUrl } from "./media";

export function databasePostToContent(post) {
  const author = post?.author && typeof post.author === "object" ? post.author : {};
  const authorId = String(author._id || post?.author || "");
  const media = (Array.isArray(post?.media) ? post.media : []).map((item) => ({
    ...item,
    type: item.resourceType || item.type || "image",
  }));
  const videoMedia = media.find((item) => item.type === "video");
  const postType = ["video", "reel"].includes(post?.postType) ? post.postType : "post";

  return normalizeContent({
    id: String(post._id), author: author.name || "LikeUp User",
    authorUsername: author.username || "", authorPhoto: author.profilePhoto || "",
    authorId, userId: authorId, type: postType, postType, media,
    // The saved Cloudinary secure_url (media.url) is the canonical playback source.
    // Optional eager renditions must not replace the uploaded asset in players.
    mediaType: media[0]?.type || "text", mediaUrl: videoMedia?.url || media[0]?.url || "",
    hasAudio: videoMedia?.hasAudio ?? null, audioCodec: videoMedia?.audioCodec || "",
    mimeType: videoMedia?.mimeType || "",
    mediaUrls: media.filter((item) => item.type === "image").map((item) => item.url),
    thumbnailUrl: post.thumbnailUrl || videoMedia?.thumbnailUrl || getVideoPosterUrl(videoMedia?.url),
    title: post.title || "", caption: post.caption || "",
    category: post.category || "Entertainment", location: post.location || "",
    musicName: post.musicName || "",
    poll: post.poll?.question ? {
      question: post.poll.question,
      options: (post.poll.options || []).map((option) => ({
        id: String(option._id || option.id || ""), text: option.text || "",
        votes: (option.votes || []).map(String),
      })),
    } : null,
    visibility: post.visibility || "public", audience: post.visibility || "public",
    likes: Number(post.likes) || 0, likedBy: (post.likedBy || []).map(String),
    comments: (post.comments || []).map((comment) => ({
      id: String(comment._id), text: comment.text || "",
      userId: String(comment.user?._id || comment.user || ""),
      author: comment.user?.name || "LikeUp User",
      authorUsername: comment.user?.username || "", createdAt: comment.createdAt,
    })),
    savedBy: (post.savedBy || []).map(String), views: Number(post.views) || 0,
    createdAt: post.createdAt,
  });
}
