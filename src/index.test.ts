import express from "express";
import type { NextFunction, Request, Response } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITEVERIFY_URL, turnstile } from "./index";

const SECRET = "test-secret";

const jsonResponse = (body: unknown) =>
  new globalThis.Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });

const mockReq = (overrides: Partial<Request> = {}) =>
  ({
    body: { token: "tok" },
    headers: {},
    socket: { remoteAddress: "10.0.0.1" },
    ...overrides,
  }) as unknown as Request;

const mockRes = () => {
  const res = {} as Response;
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const sentForm = (fetchMock: ReturnType<typeof vi.fn>) => {
  const [, init] = fetchMock.mock.calls[0];
  return init.body as FormData;
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: true }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("turnstile.validate (unit)", () => {
  it("returns a middleware function", () => {
    const mw = turnstile.validate(SECRET);
    expect(typeof mw).toBe("function");
    expect(mw.length).toBe(3);
  });

  it.each([
    ["body is undefined", undefined],
    ["body is empty", {}],
    ["token is empty string", { token: "" }],
    ["token is not a string", { token: { $ne: null } }],
  ])("rejects with 400 when %s", async (_label, body) => {
    const res = mockRes();
    const next = vi.fn();

    await turnstile.validate(SECRET)(mockReq({ body }), res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      data: { message: "No token provided" },
    });
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POSTs secret, token and remote IP to siteverify", async () => {
    await turnstile.validate(SECRET)(mockReq(), mockRes(), vi.fn());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.method).toBe("POST");

    const form = sentForm(fetchMock);
    expect(form.get("secret")).toBe(SECRET);
    expect(form.get("response")).toBe("tok");
    expect(form.get("remoteip")).toBe("10.0.0.1");
  });

  it("prefers the cf-connecting-ip header over the socket address", async () => {
    const req = mockReq({ headers: { "cf-connecting-ip": "203.0.113.7" } });
    await turnstile.validate(SECRET)(req, mockRes(), vi.fn());

    expect(sentForm(fetchMock).get("remoteip")).toBe("203.0.113.7");
  });

  it("uses the first value when cf-connecting-ip is repeated", async () => {
    const req = mockReq({
      headers: { "cf-connecting-ip": ["203.0.113.7", "198.51.100.1"] } as never,
    });
    await turnstile.validate(SECRET)(req, mockRes(), vi.fn());

    expect(sentForm(fetchMock).get("remoteip")).toBe("203.0.113.7");
  });

  it("omits remoteip when no IP is available", async () => {
    const req = mockReq({ socket: {} as never });
    await turnstile.validate(SECRET)(req, mockRes(), vi.fn());

    expect(sentForm(fetchMock).has("remoteip")).toBe(false);
  });

  it("calls next() and sends nothing when Cloudflare accepts the token", async () => {
    const res = mockRes();
    const next: NextFunction = vi.fn();

    await turnstile.validate(SECRET)(mockReq(), res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([
    ["success is false", { success: false, "error-codes": ["invalid-input-response"] }],
    ["success is missing", {}],
    ["success is truthy but not true", { success: "true" }],
  ])("rejects with 'Invalid token' when %s", async (_label, body) => {
    fetchMock.mockResolvedValue(jsonResponse(body));
    const res = mockRes();
    const next = vi.fn();

    await turnstile.validate(SECRET)(mockReq(), res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      data: { message: "Invalid token" },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects with the error message when fetch fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const res = mockRes();
    const next = vi.fn();

    await turnstile.validate(SECRET)(mockReq(), res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      data: { message: "TypeError: fetch failed" },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects when Cloudflare returns a non-JSON body", async () => {
    fetchMock.mockResolvedValue(new globalThis.Response("<html>502</html>"));
    const res = mockRes();
    const next = vi.fn();

    await turnstile.validate(SECRET)(mockReq(), res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
  });

  it("does not swallow errors thrown by the next handler", async () => {
    const res = mockRes();
    const boom = new Error("downstream");
    const next = vi.fn(() => {
      throw boom;
    });

    await expect(
      turnstile.validate(SECRET)(mockReq(), res, next)
    ).rejects.toBe(boom);
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe("turnstile.validate (express integration)", () => {
  const makeApp = () => {
    const app = express();
    app.use(express.json());
    app.post("/verify", turnstile.validate(SECRET), (_req, res) => {
      res.json({ ok: true });
    });
    return app;
  };

  it("returns 400 without a token", async () => {
    const r = await request(makeApp()).post("/verify").send({});

    expect(r.status).toBe(400);
    expect(r.body).toEqual({ success: false, data: { message: "No token provided" } });
  });

  it("returns 400 when no body parser is installed", async () => {
    const app = express();
    app.post("/verify", turnstile.validate(SECRET), (_req, res) => {
      res.json({ ok: true });
    });

    const r = await request(app).post("/verify").send({ token: "tok" });

    expect(r.status).toBe(400);
    expect(r.body.data.message).toBe("No token provided");
  });

  it("reaches the route handler when the token is valid", async () => {
    const r = await request(makeApp()).post("/verify").send({ token: "tok" });

    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
  });

  it("returns 400 when the token is invalid", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: false }));

    const r = await request(makeApp()).post("/verify").send({ token: "bad" });

    expect(r.status).toBe(400);
    expect(r.body).toEqual({ success: false, data: { message: "Invalid token" } });
  });

  it("works with urlencoded form posts", async () => {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.post("/verify", turnstile.validate(SECRET), (_req, res) => {
      res.json({ ok: true });
    });

    const r = await request(app).post("/verify").type("form").send("token=tok");

    expect(r.status).toBe(200);
    expect(sentForm(fetchMock).get("response")).toBe("tok");
  });

  it("forwards cf-connecting-ip from the incoming request", async () => {
    await request(makeApp())
      .post("/verify")
      .set("CF-Connecting-IP", "203.0.113.7")
      .send({ token: "tok" });

    expect(sentForm(fetchMock).get("remoteip")).toBe("203.0.113.7");
  });

  it("routes errors from downstream handlers to the express error handler", async () => {
    const app = express();
    app.use(express.json());
    app.post("/verify", turnstile.validate(SECRET), () => {
      throw new Error("downstream");
    });
    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).json({ error: err.message });
    });

    const r = await request(app).post("/verify").send({ token: "tok" });

    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: "downstream" });
  });
});
