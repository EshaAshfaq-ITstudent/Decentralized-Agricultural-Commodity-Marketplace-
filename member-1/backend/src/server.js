const app = require("./app");
const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`AgroTrust API (Member 1) on :${port}`));
