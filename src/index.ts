import type { NextFunction, Request, RequestHandler, Response } from "express";

export const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const reject = (res: Response, message: string) => {
  res.status(400).json({ success: false, data: { message } });
};

const clientIp = (req: Request): string | undefined => {
  const header = req.headers["cf-connecting-ip"];
  const ip = Array.isArray(header) ? header[0] : header;
  return ip || req.socket?.remoteAddress;
};

// validate takes Turnstile secret key and returns a middleware function
const validate =
  (secret: string): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    const token = req.body?.token;

    if (typeof token !== "string" || !token) {
      return reject(res, "No token provided");
    }

    const formData = new FormData();
    formData.append("secret", secret);
    formData.append("response", token);
    const ip = clientIp(req);
    if (ip) formData.append("remoteip", ip);

    let success: boolean;
    try {
      const response = await fetch(SITEVERIFY_URL, {
        method: "POST",
        body: formData,
      });
      const json = (await response.json()) as { success?: unknown };
      success = json.success === true;
    } catch (error) {
      return reject(res, String(error));
    }

    if (!success) {
      return reject(res, "Invalid token");
    }

    // Called outside the try so errors from later handlers reach Express, not our catch.
    next();
  };

export const turnstile = {
  validate,
};
