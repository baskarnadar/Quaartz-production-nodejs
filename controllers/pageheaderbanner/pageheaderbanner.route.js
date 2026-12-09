const express = require("express");
const router = express.Router();
const banner = require("./pageheaderbanner.controller");
const { protectAPI } = require("../middleware/auth");

// Used by the mobile app and the CMS list
router.post("/getlist", banner.getlist);

// CMS only
router.post("/getinfo", protectAPI, banner.getinfo);
router.post("/save", protectAPI, banner.save);
router.post("/del", protectAPI, banner.del);
router.post("/delimage", protectAPI, banner.delimage);

module.exports = router;
