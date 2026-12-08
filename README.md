# express-turnstile

Validate your CloudFlare Turnstile token using a Express middleware.

Works with Express 4 and 5, CommonJS and ES modules, and ships TypeScript types. Requires Node.js 18+.

## Usage

```
npm install express-turnstile
```

Middleware is executed by calling `turnstile.validate(siteSecret)`. It reads the token from `req.body.token`, so a body parser (`express.json()` or `express.urlencoded()`) must run before it.

```js
const express = require("express");
const { turnstile } = require("express-turnstile");

const app = express();
app.use(express.json());

app.post(
  "/verify",
  turnstile.validate(process.env.TURNSTILE_SECRET),
  (req, res) => {
    res.json({ message: "verified!" });
  }
);

app.listen(3000, () => {
  console.log("Server started on port 3000");
});
```

Or as module

```js
import express from "express";
import { turnstile } from "express-turnstile";

const app = express();
app.use(express.json());

app.post(
  "/verify",
  turnstile.validate(process.env.TURNSTILE_SECRET),
  (req, res) => {
    res.json({ message: "verified!" });
  }
);

app.listen(3000, () => {
  console.log("Server started on port 3000");
});
```

If the client IP is available in the `CF-Connecting-IP` header it is forwarded to Cloudflare, otherwise the socket address is used.

## Responses

When validation fails the middleware responds with status `400` and does not call the next handler:

```json
{ "success": false, "data": { "message": "No token provided" } }
```

`message` is `"No token provided"`, `"Invalid token"`, or the error text if Cloudflare could not be reached.

## Testing

Cloudflare provides [dummy secret keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) for development: `1x0000000000000000000000000000000AA` always passes and `2x0000000000000000000000000000000AA` always fails.

To run this package's own tests:

```
npm install
npm test
```
