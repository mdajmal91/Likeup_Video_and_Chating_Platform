import express from "express";
import Call from "../models/Call.js";
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();
router.use(protect);

// Get call history for current user
router.get("/", async (req, res) => {
  try {
    const calls = await Call.find({
      $or: [{ caller: req.user._id }, { recipient: req.user._id }],
    })
      .sort({ startedAt: -1 })
      .limit(100)
      .populate("caller", "name username profilePhoto")
      .populate("recipient", "name username profilePhoto");

    return res.json({
      success: true,
      data: calls,
    });
  } catch (error) {
    console.error("Get call history error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch call history",
    });
  }
});

// Get missed calls
router.get("/missed", async (req, res) => {
  try {
    const missedCalls = await Call.find({
      recipient: req.user._id,
      status: "missed",
    })
      .sort({ startedAt: -1 })
      .limit(20)
      .populate("caller", "name username profilePhoto");

    return res.json({
      success: true,
      data: missedCalls,
    });
  } catch (error) {
    console.error("Get missed calls error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch missed calls",
    });
  }
});

// Get call by ID
router.get("/:callId", async (req, res) => {
  try {
    const call = await Call.findOne({
      _id: req.params.callId,
      $or: [{ caller: req.user._id }, { recipient: req.user._id }],
    })
      .populate("caller", "name username profilePhoto")
      .populate("recipient", "name username profilePhoto");

    if (!call) {
      return res.status(404).json({
        success: false,
        message: "Call not found",
      });
    }

    return res.json({
      success: true,
      data: call,
    });
  } catch (error) {
    console.error("Get call error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch call",
    });
  }
});

// Delete call from history
router.delete("/:callId", async (req, res) => {
  try {
    const call = await Call.findOne({
      _id: req.params.callId,
      $or: [{ caller: req.user._id }, { recipient: req.user._id }],
    });

    if (!call) {
      return res.status(404).json({
        success: false,
        message: "Call not found",
      });
    }

    await call.deleteOne();

    return res.json({
      success: true,
      message: "Call removed from history",
    });
  } catch (error) {
    console.error("Delete call error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete call",
    });
  }
});

export default router;