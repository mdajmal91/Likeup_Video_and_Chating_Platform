import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: 2,
      maxlength: 50,
    },

    username: {
      type: String,
      required: [true, "Username is required"],
      unique: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 30,
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      trim: true,
      lowercase: true,
    },

    mobile: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 15,
    },

    password: {
      type: String,
      required: [true, "Password is required"],
      select: false,
    },

    profilePhoto: {
      type: String,
      default: "",
    },

    bio: {
      type: String,
      default: "",
      maxlength: 300,
    },
    location: { type: String, default: "", trim: true, maxlength: 100 },

    website: { type: String, default: "", maxlength: 300 },
    coverPhoto: { type: String, default: "" },
    isPrivate: { type: Boolean, default: false },
    isOnline: { type: Boolean, default: false, index: true },
    lastSeen: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0 },

    followers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    following: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    followRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    sentFollowRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    passwordResetTokenHash: {
      type: String,
    },

    passwordResetExpires: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

const User = mongoose.models.User || mongoose.model("User", userSchema);

export default User;
