const handler = require("../[...route].js");

module.exports = async function mediaUploadHandler(req, res) {
  return handler(req, res);
};
