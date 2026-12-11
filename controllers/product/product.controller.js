const { connectToMongoDB } = require("../../database/mongodb");
const { generateUniqueId } = require("../../controllers/operation/operation");
const { categoryImageUrl } = require("./product.category.controller");

// Link to the product's own banner (S3 "files/product/banner/"), or "" when it has none.
// Older products saved the product image name as PrdBanner; that file is not in
// the banner folder, so those count as "no banner" and the app uses its default.
function productBannerUrl(product) {
  const banner = String(product?.PrdBanner || "").trim();
  if (!banner || banner === String(product?.PrdThumb || "").trim()) return "";
  const root = String(process.env.IMAGEURL || "").replace(/\/+$/, "");
  return `${root}/product/banner/${banner}`;
}

// Adds PrdCategoryImageUrl (the product's category image, or "").
// The app shows it on the product header when the product has no banner.
async function attachCategoryImage(db, product) {
  product.PrdCategoryImageUrl = "";
  if (!product?.CategoryID) return;
  const category = await db
    .collection("tblProductCategory")
    .findOne({ CategoryID: product.CategoryID }, { projection: { _id: 0, PrdCategoryImage: 1 } });
  product.PrdCategoryImageUrl = categoryImageUrl(category?.PrdCategoryImage);
}
// Helper function to send responses
function sendResponse(res, message, error, results,totalCount) {
  res.status(error ? 400 : 200).json({
    'statusCode': error ? 400 : 200,
    'message': message,
    'data': results,
    'error': error,
    'totalCount':totalCount
  });
}


const { readAppDisplaySetting } = require("../setting/setting.controller");

// ---------------------------------------------------------------------
// Product Description / Specification visibility
// Per product:  tblProduct.IsShowPrdDesc / IsShowPrdSpec  ("YES" | "NO", missing = "YES")
// Global:       tblappsetting.ShowPrdDesc / ShowPrdSpec
// The app shows a section only when BOTH are "YES".
// ---------------------------------------------------------------------
const yesNo = (v, fallback = "YES") => {
  if (v === undefined || v === null || v === "") return fallback;
  const s = String(v).trim().toUpperCase();
  return s === "YES" || s === "1" || s === "TRUE" ? "YES" : "NO";
};

function applyVisibility(product, appSetting) {
  product.IsShowPrdDesc = yesNo(product.IsShowPrdDesc);
  product.IsShowPrdSpec = yesNo(product.IsShowPrdSpec);
  product.ShowPrdDesc =
    appSetting.ShowPrdDesc === "YES" && product.IsShowPrdDesc === "YES" ? "YES" : "NO";
  product.ShowPrdSpec =
    appSetting.ShowPrdSpec === "YES" && product.IsShowPrdSpec === "YES" ? "YES" : "NO";
  return product;
}

// ---------------------------------------------------------------------
// POST /api/product/getProductDescription   (public: app + CMS)
// body: { ProductID }
// -> { ProductID, PrdName, ArPrdName, PrdDesc, PrdFullDesc, ArPrdFullDesc,
//      IsShowPrdDesc, IsShowPrdSpec, ShowPrdDesc, ShowPrdSpec }
// PrdFullDesc falls back to the short PrdDesc when no full description was entered.
// ---------------------------------------------------------------------
exports.getProductDescription = async (req, res, next) => {
  try {
    const ProductID = String(req.body?.ProductID || "").trim();
    if (!ProductID) {
      return sendResponse(res, "ProductID is required", true, null, null);
    }

    const db = await connectToMongoDB();
    const product = await db.collection("tblProduct").findOne(
      { ProductID },
      {
        projection: {
          _id: 0,
          ProductID: 1,
          PrdName: 1,
          ArPrdName: 1,
          PrdDesc: 1,
          PrdFullDesc: 1,
          ArPrdFullDesc: 1,
          IsShowPrdDesc: 1,
          IsShowPrdSpec: 1,
          PrdBanner: 1,
          PrdThumb: 1,
          CategoryID: 1,
        },
      }
    );

    if (!product) {
      return sendResponse(res, "No product found", true, null, null);
    }

    const appSetting = await readAppDisplaySetting(db);
    applyVisibility(product, appSetting);

    product.HasFullDesc = String(product.PrdFullDesc || "").trim() !== "" ? "YES" : "NO";
    product.PrdFullDesc = String(product.PrdFullDesc || "").trim() || String(product.PrdDesc || "");
    product.ArPrdFullDesc = String(product.ArPrdFullDesc || "").trim();
    product.PrdBannerImageUrl = productBannerUrl(product);
    await attachCategoryImage(db, product);

    return sendResponse(res, "Product description found.", null, product, null);
  } catch (error) {
    console.error("[getProductDescription] Error:", error);
    next(error);
  }
};

// ---------------------------------------------------------------------
// POST /api/product/saveProductDescription   (CMS, protected)
// body: { ProductID, PrdFullDesc, ArPrdFullDesc, IsShowPrdDesc, ModifyBy }
// ---------------------------------------------------------------------
exports.saveProductDescription = async (req, res, next) => {
  try {
    const ProductID = String(req.body?.ProductID || "").trim();
    if (!ProductID) {
      return sendResponse(res, "ProductID is required.", true, null, null);
    }

    const $set = {
      PrdFullDesc: String(req.body?.PrdFullDesc ?? "").trim(),
      ArPrdFullDesc: String(req.body?.ArPrdFullDesc ?? "").trim(),
      modifyAt: new Date(),
      updatedBy: req.body?.ModifyBy || "USER",
    };
    if (req.body?.IsShowPrdDesc !== undefined) {
      $set.IsShowPrdDesc = yesNo(req.body.IsShowPrdDesc);
    }

    const db = await connectToMongoDB();
    const result = await db.collection("tblProduct").updateOne({ ProductID }, { $set });

    if (result.matchedCount === 0) {
      return sendResponse(res, "No product found to update.", true, null, null);
    }

    return sendResponse(res, "Product description saved successfully.", null, { ProductID, ...$set }, null);
  } catch (error) {
    console.error("[saveProductDescription] Error:", error);
    next(error);
  }
};

// ---------------------------------------------------------------------
// POST /api/product/updateProductVisibility   (CMS, protected)
// body: { ProductID, IsShowPrdDesc?, IsShowPrdSpec? }
// ---------------------------------------------------------------------
exports.updateProductVisibility = async (req, res, next) => {
  try {
    const ProductID = String(req.body?.ProductID || "").trim();
    if (!ProductID) {
      return sendResponse(res, "ProductID is required.", true, null, null);
    }

    const $set = { modifyAt: new Date() };
    if (req.body?.IsShowPrdDesc !== undefined) $set.IsShowPrdDesc = yesNo(req.body.IsShowPrdDesc);
    if (req.body?.IsShowPrdSpec !== undefined) $set.IsShowPrdSpec = yesNo(req.body.IsShowPrdSpec);

    if (!("IsShowPrdDesc" in $set) && !("IsShowPrdSpec" in $set)) {
      return sendResponse(res, "Send IsShowPrdDesc and/or IsShowPrdSpec.", true, null, null);
    }

    const db = await connectToMongoDB();
    const result = await db.collection("tblProduct").updateOne({ ProductID }, { $set });
    if (result.matchedCount === 0) {
      return sendResponse(res, "No product found to update.", true, null, null);
    }

    return sendResponse(res, "Product visibility updated.", null, { ProductID, ...$set }, null);
  } catch (error) {
    console.error("[updateProductVisibility] Error:", error);
    next(error);
  }
};

exports.getProductSpec = async (req, res, next) => {
  try {
    const ProductID = req.body.ProductID;
    console.log(ProductID);
    const query = { productId: ProductID };
    const db = await connectToMongoDB();
   
   
   const collection = await db.collection('tblProductSpec');

   collection.find({ ProductID: ProductID }).toArray()
   .then(documents => {
    sendResponse(res, "Spec  successfully.",  null , documents,null);
   })
   .catch(err => {
    sendResponse(res, "No Spec  ",  null , documents,null);
   });

    
  } catch (error) {
    console.log(error);
    next(error);
  }
};

 exports.createProductSpec = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();

    // =========================================================
    // Get and validate request data
    // =========================================================
    const ProductID = String(req.body?.ProductID || "").trim();
    const PrdSpecDesc = String(req.body?.PrdSpecDesc || "").trim();
    const ArPrdSpecDesc = String(req.body?.ArPrdSpecDesc || "").trim(); // NEW: Arabic specification

    if (!ProductID) {
      return sendResponse(
        res,
        "ProductID is required.",
        true,
        null,
        null
      );
    }

    if (!PrdSpecDesc && !ArPrdSpecDesc) {
      return sendResponse(
        res,
        "Enter the product specification in English or Arabic.",
        true,
        null,
        null
      );
    }

    const productSpecCollection = db.collection("tblProductSpec");

    // optional show / hide flag sent from the CMS specification popup
    if (req.body?.IsShowPrdSpec !== undefined) {
      await db.collection("tblProduct").updateOne(
        { ProductID: ProductID },
        { $set: { IsShowPrdSpec: yesNo(req.body.IsShowPrdSpec), modifyAt: new Date() } }
      );
    }

    // =========================================================
    // Check whether ProductID already exists
    // =========================================================
    const existingProductSpec = await productSpecCollection.findOne({
      ProductID: ProductID,
    });

    // =========================================================
    // Update existing product specification
    // =========================================================
    if (existingProductSpec) {
      const updateResult = await productSpecCollection.updateOne(
        {
          ProductID: ProductID,
        },
        {
          $set: {
            PrdSpecDesc: PrdSpecDesc,
            ArPrdSpecDesc: ArPrdSpecDesc,
            UpdatedDate: new Date(),
          },
        }
      );

      return sendResponse(
        res,
        "Product specification updated successfully.",
        null,
        {
          ProductID: ProductID,
          PrdSpecDesc: PrdSpecDesc,
          ArPrdSpecDesc: ArPrdSpecDesc,
          matchedCount: updateResult.matchedCount,
          modifiedCount: updateResult.modifiedCount,
        },
        null
      );
    }

    // =========================================================
    // Insert new product specification
    // =========================================================
    const productSpecItem = {
      ProductID: ProductID,
      PrdSpecDesc: PrdSpecDesc,
      ArPrdSpecDesc: ArPrdSpecDesc,
      CreatedDate: new Date(),
      UpdatedDate: new Date(),
    };

    const insertResult = await productSpecCollection.insertOne(
      productSpecItem
    );

    return sendResponse(
      res,
      "Product specification inserted successfully.",
      null,
      {
        ...productSpecItem,
        insertedId: insertResult.insertedId,
      },
      null
    );
  } catch (error) {
    console.error("[createProductSpec] Error:", error);
    next(error);
  }
};





exports.getProductSize = async (req, res, next) => {
  
  const ProductID = req.body.ProductID;
  const query = { productId: ProductID };
  try {
    var url =process.env.IMAGEURL+"product/";
    const db = await connectToMongoDB();
    const items = await db.collection('tblProductSize').findOne(query).toArray(); 
    const products = await items.find().toArray();
    var PrdSizeVal=url+"PrdSize/"
    for (const product of products) {
         
      product.PrdSizeImageUrl = product.PrdGridList+PrdSizeVal;
        
      const result = await collection.updateOne(query, updateDoc);
      
  } 
    sendResponse(res, "Data fetched successfully .", null , result,null);
  } catch (error) {
    console.log(error);
    next(error);
  }

};


 exports.getProductByColor = async (req, res, next) => {
  const url =process.env.IMAGEURL+"product/";
  try {
    const { ProductColorName, ArPrdColorName, PrdColorCode } = req.body;
    console.log("Filters received:", { ProductColorName, ArPrdColorName, PrdColorCode });

    const db = await connectToMongoDB();
    const colorCollection = db.collection('tblProductColor');
    const productCollection = db.collection('tblProduct');

    // Step 1: Build dynamic filter
    const colorFilter = {};
    if (ProductColorName) colorFilter.EnPrdColorName = ProductColorName;
    if (ArPrdColorName) colorFilter.ArPrdColorName = ArPrdColorName;
    if (PrdColorCode) colorFilter.PrdColorCode = PrdColorCode;

    // Step 2: Find color documents based on filter
    const colorDocs = await colorCollection.find(colorFilter).toArray();

    if (!colorDocs.length) {
      return sendResponse(res, "No products found matching the color criteria.", null, [], null);
    }

    // Step 3: Extract ProductIDs
    const productIds = colorDocs.map(doc => doc.ProductID);

    // Step 4: Find matching products in tblProduct
    const productDocs = await productCollection.find({
      ProductID: { $in: productIds }
    }).toArray();

  const GridListUrl=url+"gridlist/"
  const LargeUrl=url+"large/"
  const ThumbUrl=url+"thumb/"
  const BannerUrl=url+"banner/"


     for (const product of productDocs) {
         
      product.PrdGridListUrl = GridListUrl+product.PrdGridList;
      product.PrdThumbImageUrl = ThumbUrl+product.PrdThumb;
      product.PrdLargeImageUrl = LargeUrl+product.PrdLarge;
      product.PrdBannerImageUrl =BannerUrl+ product.PrdBanner;
      
     
      
  } 

    return sendResponse(res, "Products retrieved successfully.", null, productDocs, null);

  } catch (error) {
    console.error("Error in getProductByColor:", error);
    return sendResponse(res, "Server Error", error.message, null, null);
  }
};


 exports.getProductByProductID = async (req, res, next) => {
    const url =process.env.IMAGEURL+"product/";
  try {
    const ProductID = req.body.ProductID;

    if (!ProductID) {
      return sendResponse(res, "ProductID is required", null, null, null);
    }

    const db = await connectToMongoDB();
    const collection = db.collection('tblProduct');

    // Fetch product by ProductID
    const documents = await collection.find({ ProductID }).toArray();

    if (!documents || documents.length === 0) {
      return sendResponse(res, "No product found", null, null, null);
    }

    // Build image URLs
    const baseUrl = url || ''; // Ensure url is defined
    const GridListUrl = baseUrl + "gridlist/";
    const LargeUrl = baseUrl + "large/";
    const ThumbUrl = baseUrl + "thumb/";
    const BannerUrl = baseUrl + "banner/";
    const imageURL = baseUrl + "images/";

    // Global show / hide switches (CMS > Settings > App Display Settings)
    const appSetting = await readAppDisplaySetting(db);

    // Attach image URLs
    documents.forEach(product => {
      product.PrdGridListUrl = GridListUrl + product.PrdGridList;
      product.PrdThumbImageUrl = ThumbUrl + product.PrdThumb;
      product.PrdLargeImageUrl = LargeUrl + product.PrdLarge;
      product.PrdBannerImageUrl = productBannerUrl(product);
      product.ProductImageUrl = imageURL + product.PrdThumb;
      applyVisibility(product, appSetting);
    });

    await attachCategoryImage(db, documents[0]);

    // Return single product if found
    sendResponse(res, "Product Found.", null, documents[0], null);

  } catch (error) {
    console.error("Error in getProductByProductID:", error);
    next(error);
  }
};


exports.createProduct = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const Productitem = {
      ...req.body,
      ProductID:generateUniqueId(),
      createdAt: new Date(),
      modifiedAt: new Date()
    };

    const result = await db.collection('tblProduct').insertOne(Productitem);
    sendResponse(res, "Product inserted successfully.", null, result, null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};


exports.getProduct = async (req, res, next) => {
  try {
    const url =process.env.IMAGEURL+"product/";
    const db = await connectToMongoDB();
    const items = await db.collection('tblProduct').find().toArray();
   
    const GridListUrl=url+"gridlist/"
    const LargeUrl=url+"large/"
    const ThumbUrl=url+"thumb/"
    const BannerUrl=url+"banner/"
    const imageURL=url+"images/"

    for (const product of items) {
         
      product.PrdGridListUrl = GridListUrl+product.PrdGridList;
      product.PrdThumbImageUrl = ThumbUrl+product.PrdThumb;
      product.PrdLargeImageUrl = LargeUrl+product.PrdLarge;
      product.PrdBannerImageUrl =BannerUrl+ product.PrdBanner;
        product.ProductImageUrl =imageURL+ product.PrdThumb;
      
      
  } 
    sendResponse(res, "Data fetched successfully .", null , items,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};


exports.getProductColor = async (req, res, next) => {
  try {
    const ProductID = req.body.ProductID;
    const query = { productId: ProductID };
    const db = await connectToMongoDB();
    const items = await db.collection('tblProductColor').find().toArray();
    sendResponse(res, "Data fetched successfully .", null , items,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

exports.getProductColorByID = async (req, res, next) => {
  try {
    const ProductID = req.body.ProductID;
    const query = { productId: ProductID };
    const db = await connectToMongoDB();
    const items = await db.collection('tblProductColor').findOne(query).toArray();
    sendResponse(res, "Data fetched successfully .", null , items,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

exports.createProductColor = async (req, res, next) => {

 

  // Define the order data object
  const ItemData = {
    ...    req.body,
    PrdColorCodeID :generateUniqueId(),
  
  };

  try {
    const db = await connectToMongoDB();
   
    const result = await db.collection('tblProductColor').insertOne(ItemData);
    sendResponse(res, "Product color inserted successfully.",  null , result,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};
 exports.getAllProductsList = async (req, res, next) => {
  const url = process.env.IMAGEURL + "product/";

  try {
    const { page = 1, limit = 5 } = req.body;

    const db = await connectToMongoDB();
    const collection = db.collection("tblProduct");

    const skip = (page - 1) * limit;

    const products = await collection.aggregate([
      {
        $lookup: {
          from: "tblProductCategory",
          localField: "CategoryID",
          foreignField: "CategoryID",
          as: "category"
        }
      },
      { $unwind: "$category" },
      {
        $project: {
          PrdDiscount : 1,
          ProductID: 1,
          PrdCodeNo: 1,
          PrdName: 1,
          ArPrdName: 1,
          PrdThumb: 1,
          PrdLarge: 1,
          PrdBanner: 1,
          PrdGridList: 1,
          PrdDesc: 1,
          PrdFullDesc: 1,
          ArPrdFullDesc: 1,
          IsShowPrdDesc: 1,
          IsShowPrdSpec: 1,
          PrdAmount: 1,
          PrdColorCode: 1,
          modifyAt: 1,
          createdAt: 1,
          IsDataStatus: 1,
          CategoryID: 1,
          EnCategoryName: "$category.EnCategoryName",
          ArCategoryName: "$category.ArCategoryName"
        }
      },
      { $sort: { createdAt: -1 } }, // Order by createdAt DESC
      { $skip: skip },
      { $limit: parseInt(limit) },
      // NEW: how many order lines use this product (CMS blocks delete when > 0)
      {
        $lookup: {
          from: "tblorderdetails",
          localField: "ProductID",
          foreignField: "ProductID",
          as: "_orderLines"
        }
      },
      { $addFields: { InOrderCount: { $size: "$_orderLines" } } },
      { $project: { _orderLines: 0 } }
    ]).toArray();

    // Image URL building
    const GridListUrl = url + "gridlist/";
    const LargeUrl = url + "large/";
    const ThumbUrl = url + "thumb/";
    const BannerUrl = url + "banner/";
    const imageURL = url + "images/";

    for (const product of products) {
      product.PrdGridListUrl = GridListUrl + product.PrdGridList;
      product.PrdThumbImageUrl = ThumbUrl + product.PrdThumb;
      product.PrdLargeImageUrl = LargeUrl + product.PrdLarge;
      product.PrdBannerImageUrl = BannerUrl + product.PrdBanner;
      product.ProductImageUrl = imageURL + product.PrdThumb;
    }

    const totalCount = await collection.countDocuments();

    sendResponse(res, "Products Found.", null, products, totalCount);
  } catch (error) {
    console.error("Error in getAllProductsList:", error);
    next(error);
  }
};



//--------------product Size---------------------------------


exports.getProductSizeAll = async (req, res, next) => {
  try {
    
    const db = await connectToMongoDB();
    const items = await db.collection('tblProductSize').find().toArray();
    sendResponse(res, "Data fetched successfully .", null , items,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

exports.getProductSize = async (req, res, next) => {
  try {
    const ProductID = req.body.ProductID;
    console.log(ProductID);
    const query = { productId: ProductID };
    const db = await connectToMongoDB();
    const items = await db.collection('tblProductSize').find().toArray();
   // sendResponse(res, "Spec inserted successfully.",  null , items,null);
    
   
   const collection = await db.collection('tblProductSize');

   collection.find({ ProductID: ProductID }).toArray()
   .then(documents => {
    sendResponse(res, "Spec fetech successfully.",  null , documents,null);
   })
   .catch(err => {
    sendResponse(res, "No Spec  ",  null , documents,null);
   });

    
  } catch (error) {
    console.log(error);
    next(error);
  }
};

exports.createProductSize = async (req, res, next) => {

  // Define the order data object
  const ItemData = {
    ...    req.body,
    PrdSizeID :generateUniqueId(),
  
  };


  try {
    const db = await connectToMongoDB();
    const result = await db.collection('tblProductSize').insertOne(ItemData);
    sendResponse(res, "Size inserted successfully.",  null , result,null);
  } catch (error) {
    console.log(error);
    next(error);
  }
};

exports.Oldgetcategoryproductlist = async (req, res, next) => {

  const url =process.env.IMAGEURL+"product/";  
  const GridListUrl=url+"gridlist/"
  const LargeUrl=url+"large/"
  const ThumbUrl=url+"thumb/"
  const BannerUrl=url+"banner/"
  const imageURL=url+"images/"

  const db = await connectToMongoDB();

  // Get the current location's latitude and longitude from the request
  const { currentLat, currentLon } = req.body;  // Assuming these values are passed in the request body

  try {
      // Get references to the collections
      const CategoryCollection = db.collection("tblProductCategory");
      const productinfoCollection = db.collection("tblProduct");

      // Aggregation query to get cities and related products
      const result = await CategoryCollection.aggregate([
          {
              // Lookup the products related to each products based on CategoryID
              $lookup: {
                  from: "tblProduct", // The collection to join with
                  localField: "CategoryID", // The field from Tblproducts to match
                  foreignField: "CategoryID", // The field from TblproductInfo to match
                  as: "subproductinfos" // The new field to product the matching products
              }
          },
          {
              // Project the fields we want in the final result
              $project: {
                  CategoryID: 1,  
                  EnCategoryName: 1,
                  ArCategoryName: 1,
                  PrdName: 1, // Include English products name
                  ArPrdName: 1, // Include Arabic products name
                  subproductinfos: 1  , 
                  PrdThumb:1,
                  PrdLarge:1,
                  PrdBanner:1,
                  PrdGridList:1,
                  ProductID:1,
                  
              }
          }
      ]).toArray();

      
      


      // Iterate over each products and calculate the distance for each product
      const updatedResult = result.map(products => { 

          const { subproductinfos } = products;
          // For each product in the products, calculate the distance
          products.subproductinfos = subproductinfos.map(product => { 

            const { PrdThumb, PrdGridList,PrdLarge,PrdBanner } = product;
            console.log(PrdThumb);

            for (const prd of result) {
              product.ProductImage = imageURL+PrdThumb;
              product.PrdGridListUrl = imageURL+PrdThumb;
              product.PrdThumbImageUrl = imageURL+PrdThumb;
              product.PrdLargeImageUrl = imageURL+PrdThumb;
              product.PrdBannerImageUrl =imageURL+ PrdThumb;
               
          } 
           
             
                  return {
                      ...product,
                      
                  };
             
          });

      
        
          
       
          return products;
      });

      // Send the response with updated result
      sendResponse(res, "Data fetched successfully.", null, updatedResult);
     // console.log(updatedResult);
  } catch (error) {
      sendResponse(res, "Error", null, null,null);
      console.error(error);
  } finally {
      // Close the MongoDB client (or connection will be handled by the DB connection manager)
  }
};

 exports.getcategoryproductlist = async (req, res, next) => {
    const url = process.env.IMAGEURL + "product/";
    const imageURL = url + "images/";

    const db = await connectToMongoDB();

    // Extract values from request
    const { currentLat, currentLon, SearchValue, prdtype } = req.body;

    try {
        const CategoryCollection = db.collection("tblProductCategory");

        // Build dynamic search filter
        let searchFilter = {};
        if (SearchValue && SearchValue.trim() !== "") {
            const regex = new RegExp(SearchValue, "i"); // case-insensitive
            searchFilter = {
                $or: [
                    { PrdName: { $regex: regex } },
                    { ArPrdName: { $regex: regex } }
                ]
            };
        }

        // Add prdtype filter if not "ALL"
        if (prdtype && prdtype !== "ALL") {
            searchFilter.PrdType = prdtype;
        }

        // Aggregation
        const result = await CategoryCollection.aggregate([
            {
                $lookup: {
                    from: "tblProduct",
                    let: { catId: "$CategoryID" },
                    pipeline: [
                        {
                            $match: {
                                $expr: { $eq: ["$CategoryID", "$$catId"] },
                                ...searchFilter
                            }
                        }
                    ],
                    as: "subproductinfos"
                }
            },
            // ✅ Only include categories with at least one product
            {
                $match: {
                    "subproductinfos.0": { $exists: true }
                }
            },
            {
                $project: {
                    CategoryID: 1,
                    EnCategoryName: 1,
                    ArCategoryName: 1,
                    PrdCategoryImage: 1,
                    subproductinfos: 1
                }
            }
        ]).toArray();

        // Add image URLs for products
        const updatedResult = result.map(category => {
            category.subproductinfos = category.subproductinfos.map(product => {
                const { PrdThumb } = product;
                return {
                    ...product,
                    ProductImage: imageURL + PrdThumb,
                    PrdGridListUrl: imageURL + PrdThumb,
                    PrdThumbImageUrl: imageURL + PrdThumb,
                    PrdLargeImageUrl: imageURL + PrdThumb,
                    PrdBannerImageUrl: imageURL + PrdThumb
                };
            });
            category.PrdCategoryImageUrl = categoryImageUrl(category.PrdCategoryImage);
            return category;
        });

        sendResponse(res, "Data fetched successfully.", null, updatedResult);
    } catch (error) {
        console.error(error);
        sendResponse(res, "Error", null, null);
    }
};


 exports.updateProductID = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const collection = db.collection('tblProduct');

    const { ProductID } = req.body;

    if (!ProductID) {
      return res.status(400).json({ success: false, message: "ProductID is required" });
    }

    const updateFields = {
      PrdCodeNo: req.body.PrdCodeNo,
      PrdName: req.body.PrdName,
      ArPrdName: req.body.ArPrdName,
      PrdThumb: req.body.PrdThumb,
      PrdLarge: req.body.PrdLarge,
      PrdBanner: req.body.PrdBanner,
      PrdGridList: req.body.PrdGridList,
       PrdDiscount: req.body.PrdDiscount,
      PrdDesc: req.body.PrdDesc,
      modifyAt: new Date(),
      CategoryID: req.body.CategoryID
    };

    const updateResult = await collection.updateOne(
      { ProductID: ProductID },
      { $set: updateFields }
    );

    if (updateResult.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "No product found to update" });
    }

    return res.status(200).json({ success: true, message: "Product updated successfully" });
  } catch (error) {
    console.error("Update Error:", error);
    return res.status(500).json({ success: false, message: "Internal server error" });
  }
};
 
 
const DELETED_PRODUCTS = "_delete_tblproductinfo";

// ---------------------------------------------------------------------
// POST /api/product/delproductByID   body: { ProductID }
// A product that appears in any order cannot be deleted.
// (Fixed: the old check looked in "tblOrderDetails" but the collection is
//  "tblorderdetails", so it never found anything, and the "blocked" reply was
//  sent with status 200 so the CMS showed "deleted".)
// ---------------------------------------------------------------------
exports.delproductByID = async (req, res, next) => {
  const ProductID = String(req.body?.ProductID || "").trim();

  if (!ProductID) {
    return res.status(400).json({ statusCode: 400, message: "ProductID is required", data: null, error: "validation_error" });
  }

  try {
    const db = await connectToMongoDB();

    const product = await db.collection("tblProduct").findOne({ ProductID });
    if (!product) {
      return res.status(404).json({ statusCode: 404, message: "Product not found", data: null, error: "not_found" });
    }

    // check both spellings in case an old collection still exists
    const [inOrders, inOrdersLegacy] = await Promise.all([
      db.collection("tblorderdetails").countDocuments({ ProductID }),
      db.collection("tblOrderDetails").countDocuments({ ProductID }),
    ]);
    const orderLines = inOrders + inOrdersLegacy;

    if (orderLines > 0) {
      const orderRefs = await db.collection("tblorderdetails").distinct("OrderRefNo", { ProductID });
      return res.status(400).json({
        statusCode: 400,
        message: `This product cannot be deleted. It is used in ${orderRefs.length || orderLines} order(s).`,
        data: { orderLines, orderCount: orderRefs.length },
        error: "in_orders",
      });
    }

    // ---- soft delete: keep everything in _delete_tblproductinfo ----
    const [colors, sizes, specs, cartRows] = await Promise.all([
      db.collection("tblProductColor").find({ ProductID }).toArray(),
      db.collection("tblProductSize").find({ ProductID }).toArray(),
      db.collection("tblProductSpec").find({ ProductID }).toArray(),
      db.collection("tblcart").find({ ProductID }).toArray(),
    ]);

    await db.collection(DELETED_PRODUCTS).insertOne({
      ...product, // same _id and every field
      _DeletedAt: new Date(),
      _DeletedBy: String(req.user?.prtuserid || req.user?.sub || "ADMIN"),
      _tblProductColor: colors,
      _tblProductSize: sizes,
      _tblProductSpec: specs,
      _tblcart: cartRows, // kept for reference only, not restored
    });

    const [delPrd] = await Promise.all([
      db.collection("tblProduct").deleteOne({ ProductID }),
      db.collection("tblProductColor").deleteMany({ ProductID }),
      db.collection("tblProductSize").deleteMany({ ProductID }),
      db.collection("tblProductSpec").deleteMany({ ProductID }),
      db.collection("tblcart").deleteMany({ ProductID }),
    ]);

    return res.status(200).json({
      statusCode: 200,
      message: "Product deleted. You can restore it from Deleted Products.",
      data: { ProductID, deletedCount: delPrd.deletedCount },
      error: null,
    });
  } catch (error) {
    console.error("Error in delproductByID:", error);
    return res.status(500).json({ statusCode: 500, message: "Internal Server Error", data: null, error: error.message });
  }
};

// ---------------------------------------------------------------------
// POST /api/product/deletedProductList   body: { search? }   (CMS)
// ---------------------------------------------------------------------
exports.deletedProductList = async (req, res, next) => {
  try {
    const search = String(req.body?.search || "").trim();
    const filter = {};
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ PrdName: rx }, { ArPrdName: rx }, { PrdCodeNo: rx }];
    }

    const db = await connectToMongoDB();
    const rows = await db
      .collection(DELETED_PRODUCTS)
      .aggregate([
        { $match: filter },
        { $sort: { _DeletedAt: -1 } },
        { $limit: 1000 },
        {
          $lookup: {
            from: "tblProductCategory",
            localField: "CategoryID",
            foreignField: "CategoryID",
            as: "category",
          },
        },
        {
          $project: {
            _id: 0,
            ProductID: 1,
            PrdCodeNo: 1,
            PrdName: 1,
            ArPrdName: 1,
            PrdThumb: 1,
            CategoryID: 1,
            _DeletedAt: 1,
            _DeletedBy: 1,
            EnCategoryName: { $ifNull: [{ $arrayElemAt: ["$category.EnCategoryName", 0] }, ""] },
            ArCategoryName: { $ifNull: [{ $arrayElemAt: ["$category.ArCategoryName", 0] }, ""] },
            ColorCount: { $size: { $ifNull: ["$_tblProductColor", []] } },
            SizeCount: { $size: { $ifNull: ["$_tblProductSize", []] } },
          },
        },
      ])
      .toArray();

    const imageURL = process.env.IMAGEURL + "product/images/";
    rows.forEach((r) => {
      r.ProductImageUrl = r.PrdThumb ? imageURL + r.PrdThumb : "";
    });

    const total = await db.collection(DELETED_PRODUCTS).countDocuments({});
    return res.status(200).json({ statusCode: 200, message: "Deleted products found.", data: { rows, total }, error: null });
  } catch (error) {
    console.error("Error in deletedProductList:", error);
    next(error);
  }
};

// ---------------------------------------------------------------------
// POST /api/product/restoreProduct   body: { ProductID }   (CMS)
// Puts the product back exactly as it was, with its colours, sizes and
// specification. Blocked if the product code is now used by another product.
// ---------------------------------------------------------------------
exports.restoreProduct = async (req, res, next) => {
  try {
    const ProductID = String(req.body?.ProductID || "").trim();
    if (!ProductID) {
      return res.status(400).json({ statusCode: 400, message: "ProductID is required", data: null, error: "validation_error" });
    }

    const db = await connectToMongoDB();
    const doc = await db.collection(DELETED_PRODUCTS).findOne({ ProductID });
    if (!doc) {
      return res.status(404).json({ statusCode: 404, message: "Deleted product not found", data: null, error: "not_found" });
    }

    const live = db.collection("tblProduct");
    if (await live.findOne({ ProductID })) {
      return res.status(400).json({ statusCode: 400, message: "This product already exists.", data: null, error: "exists" });
    }
    if (doc.PrdCodeNo) {
      const clash = await live.findOne({ PrdCodeNo: doc.PrdCodeNo });
      if (clash) {
        return res.status(400).json({
          statusCode: 400,
          message: `Cannot restore: product code ${doc.PrdCodeNo} is now used by "${clash.PrdName || clash.ProductID}".`,
          data: null,
          error: "conflict",
        });
      }
    }

    const { _DeletedAt, _DeletedBy, _tblProductColor, _tblProductSize, _tblProductSpec, _tblcart, ...original } = doc;

    let categoryWarning = "";
    if (original.CategoryID) {
      const cat = await db.collection("tblProductCategory").findOne({ CategoryID: original.CategoryID });
      if (!cat) categoryWarning = " Note: its category no longer exists, so choose a new category for it.";
    }

    await live.insertOne(original);

    const putBack = async (name, rows) => {
      if (!Array.isArray(rows) || !rows.length) return;
      for (const r of rows) {
        await db.collection(name).updateOne({ _id: r._id }, { $setOnInsert: r }, { upsert: true });
      }
    };
    await putBack("tblProductColor", _tblProductColor);
    await putBack("tblProductSize", _tblProductSize);
    await putBack("tblProductSpec", _tblProductSpec);

    await db.collection(DELETED_PRODUCTS).deleteOne({ ProductID });

    return res.status(200).json({
      statusCode: 200,
      message: "Product restored." + categoryWarning,
      data: { ProductID },
      error: null,
    });
  } catch (error) {
    console.error("Error in restoreProduct:", error);
    next(error);
  }
};

exports.delproductimage = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const collection = db.collection("tblprdimagegallery");

    const { PIID, ProductID } = req.body || {};

    // Validate required fields
    if (!PIID || String(PIID).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "PIID is required.",
      });
    }

    if (!ProductID || String(ProductID).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "ProductID is required.",
      });
    }

    // Delete the image record
    const deleteResult = await collection.deleteOne({
      PIID: String(PIID).trim(),
      ProductID: String(ProductID).trim(),
    });

    if (deleteResult.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Product image not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product image deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Product Image Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
      error:
        process.env.NODE_ENV === "development"
          ? error.message
          : undefined,
    });
  }
};
 
 exports.addproductimage = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const collection = db.collection("tblprdimagegallery");

    const {
      ProductImageName,
      ProductID,
      CreatedBy,
      ModifyBy,
      IsDataStatus,
    } = req.body || {};

    if (!ProductID || String(ProductID).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "ProductID is required.",
      });
    }

    if (!ProductImageName || String(ProductImageName).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "ProductImageName is required.",
      });
    }

    const productIDValue = String(ProductID).trim();
    const productImageNameValue = String(ProductImageName).trim();

    // Optional duplicate check:
    // Prevent saving the same image name twice for the same product.
    const existingImage = await collection.findOne({
      ProductID: productIDValue,
      ProductImageName: productImageNameValue,
    });

    if (existingImage) {
      return res.status(409).json({
        success: false,
        message: "This product image already exists.",
      });
    }

    const currentDate = new Date();

    const imageData = {
      PIID: generateUniqueId(),
      ProductImageName: productImageNameValue,
      ProductID: productIDValue,
      CreatedDate: currentDate,
      CreatedBy: CreatedBy ? String(CreatedBy).trim() : "",
      ModifyBy: ModifyBy ? String(ModifyBy).trim() : "",
      ModifyDate: currentDate,
      IsDataStatus:
        IsDataStatus !== undefined && IsDataStatus !== null
          ? Number(IsDataStatus)
          : 1,
    };

    const insertResult = await collection.insertOne(imageData);

    return res.status(201).json({
      success: true,
      message: "Product image added successfully.",
      data: {
        ...imageData,
        _id: insertResult.insertedId,
      },
    });
  } catch (error) {
    console.error("Add Product Image Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
      error: error.message,
    });
  }
};
   
exports.getproductimage = async (req, res, next) => {
  try {
    const db = await connectToMongoDB();
    const collection = db.collection("tblprdimagegallery");

    const { ProductID } = req.body || {};

    // Validate ProductID
    if (!ProductID || String(ProductID).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "ProductID is required.",
      });
    }

    // Get all images for the product
    const images = await collection
      .find({
        ProductID: String(ProductID).trim(),
      })
      .sort({ CreatedDate: -1 })
      .toArray();

    // Build full image URL for every gallery image
    const productImageBaseUrl =
      process.env.IMAGEURL + "product/images/";

    for (const image of images) {
      image.ProductImageNameUrl =
        productImageBaseUrl + image.ProductImageName;
    }

    // Return 200 with empty array when no images exist
    if (images.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No product images found.",
        total: 0,
        data: [],
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product images retrieved successfully.",
      total: images.length,
      data: images,
    });
  } catch (error) {
    console.error("Get Product Images Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
      error:
        process.env.NODE_ENV === "development"
          ? error.message
          : undefined,
    });
  }
};