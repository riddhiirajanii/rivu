const handler = require("../[...route].js");

module.exports = async function mediaPresign(req, res) {
  return handler(req, res);
};
