// Page Header Banner: one header image per app page.
// The app finds its image by PageID (e.g. "colorbytrend").
const { connectToMongoDB } = require("../../database/mongodb");
const { generateUniqueId } = require("../operation/operation");

const COLLECTION = "tblpageheaderbanner";

// Optional titles shown on top of the banner image
const TITLE_FIELDS = ["EnTitle1", "EnTitle2", "ArTitle1", "ArTitle2"];

function sendResponse(res, message, error, results, totalCount) {
  res.status(error ? 400 : 200).json({
    statusCode: error ? 400 : 200,
    message,
    data: results,
    error,
    totalCount,
  });
}

// "Color By Trend" -> "colorbytrend"
function cleanPageID(value) {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

// keep only the file name (strip any folder / URL part)
function cleanImageName(value) {
  return String(value || "").trim().split("/").pop();
}

function withImageUrl(doc) {
  const root = String(process.env.IMAGEURL || "").replace(/\/+$/, "");
  return {
    ...doc,
    ImageUrl: doc.ImageName ? `${root}/product/images/${doc.ImageName}` : "",
  };
}

// All header banners. Open (no token) because the app reads it too.
exports.getlist = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const list = await db
      .collection(COLLECTION)
      .find({})
      .project({
        _id: 0,
        HeaderBannerID: 1,
        PageName: 1,
        PageID: 1,
        ImageName: 1,
        EnTitle1: 1,
        EnTitle2: 1,
        ArTitle1: 1,
        ArTitle2: 1,
      })
      .sort({ PageName: 1 })
      .toArray();

    sendResponse(res, "Page header banners found.", null, list.map(withImageUrl), list.length);
  } catch (error) {
    console.error("Error in pageheaderbanner getlist:", error);
    next(error);
  }
};

// One record, for the edit form.
exports.getinfo = async (req, res, next) => {
  try {
    const HeaderBannerID = String(req.body?.HeaderBannerID || "").trim();
    if (!HeaderBannerID) return sendResponse(res, "HeaderBannerID is required", true, null, 0);

    const db = await connectToMongoDB();
    const info = await db.collection(COLLECTION).findOne({ HeaderBannerID });
    if (!info) return sendResponse(res, "Page header banner not found.", true, null, 0);

    sendResponse(res, "Page header banner found.", null, withImageUrl(info), 1);
  } catch (error) {
    console.error("Error in pageheaderbanner getinfo:", error);
    next(error);
  }
};

// Create (no HeaderBannerID) or update (with HeaderBannerID).
exports.save = async (req, res, next) => {
  try {
    const body = req.body || {};
    const HeaderBannerID = String(body.HeaderBannerID || "").trim();
    const PageName = String(body.PageName || "").trim();
    const PageID = cleanPageID(body.PageID);
    const ImageName = cleanImageName(body.ImageName);

    if (!PageName) return sendResponse(res, "Page Name is required", true, null, 0);
    if (!PageID) return sendResponse(res, "Page ID is required", true, null, 0);
    if (!HeaderBannerID && !ImageName) return sendResponse(res, "Image is required", true, null, 0);

    const db = await connectToMongoDB();
    const collection = db.collection(COLLECTION);

    const duplicate = await collection.findOne({
      PageID,
      HeaderBannerID: { $ne: HeaderBannerID },
    });
    if (duplicate) {
      return sendResponse(res, `Page ID "${PageID}" already exists.`, true, null, 0);
    }

    const fields = {
      PageName,
      PageID,
      ModifyDate: new Date(),
      ModifyBy: body.ModifyBy || "USER",
    };
    // Titles may be empty. Only overwritten when the client sends them.
    TITLE_FIELDS.forEach((name) => {
      if (body[name] !== undefined) fields[name] = String(body[name] ?? "").trim();
    });
    // On edit the image only changes when a new one was uploaded.
    if (ImageName) fields.ImageName = ImageName;

    if (HeaderBannerID) {
      const result = await collection.updateOne({ HeaderBannerID }, { $set: fields });
      if (result.matchedCount === 0) {
        return sendResponse(res, "Page header banner not found.", true, null, 0);
      }
      return sendResponse(res, "Page header banner updated successfully.", null, { HeaderBannerID }, 1);
    }

    const newItem = {
      HeaderBannerID: generateUniqueId(),
      ...fields,
      CreatedDate: new Date(),
      CreatedBy: body.ModifyBy || "USER",
    };
    await collection.insertOne(newItem);

    sendResponse(res, "Page header banner added successfully.", null, { HeaderBannerID: newItem.HeaderBannerID }, 1);
  } catch (error) {
    console.error("Error in pageheaderbanner save:", error);
    next(error);
  }
};

// Remove only the image; the record and its titles are kept.
// The app then shows its built-in picture. The file itself stays in S3.
exports.delimage = async (req, res, next) => {
  try {
    const HeaderBannerID = String(req.body?.HeaderBannerID || "").trim();
    if (!HeaderBannerID) return sendResponse(res, "HeaderBannerID is required", true, null, 0);

    const db = await connectToMongoDB();
    const result = await db.collection(COLLECTION).updateOne(
      { HeaderBannerID },
      {
        $set: {
          ImageName: "",
          ModifyDate: new Date(),
          ModifyBy: req.body?.ModifyBy || "USER",
        },
      }
    );
    if (result.matchedCount === 0) {
      return sendResponse(res, "Page header banner not found.", true, null, 0);
    }

    sendResponse(res, "Image deleted successfully.", null, { HeaderBannerID }, 1);
  } catch (error) {
    console.error("Error in pageheaderbanner delimage:", error);
    next(error);
  }
};

// Delete the record. The image file itself stays in S3.
exports.del = async (req, res, next) => {
  try {
    const HeaderBannerID = String(req.body?.HeaderBannerID || "").trim();
    if (!HeaderBannerID) return sendResponse(res, "HeaderBannerID is required", true, null, 0);

    const db = await connectToMongoDB();
    const result = await db.collection(COLLECTION).deleteOne({ HeaderBannerID });
    if (result.deletedCount === 0) {
      return sendResponse(res, "Page header banner not found.", true, null, 0);
    }

    sendResponse(res, "Page header banner deleted successfully.", null, null, 1);
  } catch (error) {
    console.error("Error in pageheaderbanner del:", error);
    next(error);
  }
};
