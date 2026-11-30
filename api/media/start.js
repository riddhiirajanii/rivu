const handler = require("../[...route].js");

module.exports = async function mediaStartHandler(req, res) {
  return handler(req, res);
};
