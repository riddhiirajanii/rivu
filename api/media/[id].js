const handler = require("../[...route].js");

module.exports = async function mediaGetHandler(req, res) {
  return handler(req, res);
};
