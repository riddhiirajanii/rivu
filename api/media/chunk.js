const handler = require("../[...route].js");

module.exports = async function mediaChunkHandler(req, res) {
  return handler(req, res);
};
