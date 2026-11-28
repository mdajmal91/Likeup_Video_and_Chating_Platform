import mongoose from "mongoose";

const callSchema = new mongoose.Schema(
  {
    caller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      enum: ["audio", "video"],
      required: true,
    },
    status: {
      type: String,
      enum: ["initiated", "ringing", "accepted", "ended", "missed", "rejected"],
      default: "initiated",
    },
    callDuration: {
      type: Number, // in seconds
      default: 0,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    endedAt: {
      type: Date,
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    // WebRTC signaling data
    sdpOffer: {
      type: String,
    },
    sdpAnswer: {
      type: String,
    },
    iceCandidates: [
      {
        candidate: String,
        sdpMid: String,
        sdpMLineIndex: Number,
      },
    ],
    // Connection state tracking
    connectionState: {
      type: String,
      enum: ["new", "connecting", "connected", "disconnected", "failed"],
      default: "new",
    },
    // TURN configuration
    turnUrl: {
      type: String,
    },
    turnUsername: {
      type: String,
    },
    turnCredential: {
      type: String,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Index for querying calls by user
callSchema.index({ caller: 1, status: 1 });
callSchema.index({ recipient: 1, status: 1 });
callSchema.index({ startedAt: -1 });

// Method to calculate duration
callSchema.methods.calculateDuration = function () {
  if (this.status === "ended" || this.status === "rejected" || this.status === "missed") {
    if (this.endedAt) {
      this.callDuration = Math.floor((this.endedAt - this.startedAt) / 1000);
    }
  }
  return this.callDuration;
};

// Static method to find recent calls for a user
callSchema.statics.findRecentByUser = function (userId) {
  return this.find({
    $or: [{ caller: userId }, { recipient: userId }],
  })
    .sort({ startedAt: -1 })
    .limit(50);
};

// Static method to find active calls for a user
callSchema.statics.findActiveByUser = function (userId) {
  return this.find({
    $or: [{ caller: userId }, { recipient: userId }],
    status: { $in: ["initiated", "ringing", "accepted"] },
  });
};

const Call = mongoose.model("Call", callSchema);

export default Call;