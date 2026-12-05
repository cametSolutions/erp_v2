import request from "supertest";
import { vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn().mockResolvedValue({ messageId: "test-message" }));
vi.mock("../../utils/mailer.js", () => ({
  createMailerTransport: () => ({ sendMail }),
  getMailerFromAddress: () => "test-sender@example.com",
}));

import app from "../../app.js";
import Company from "../../Model/CompanySchema.js";
import User from "../../Model/UserSchema.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import { buildCompanyPayload } from "../helpers/company.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function admin(number) {
  return loginAndGetAuthContext({ userOverrides: {
    userName: `Management Admin ${number}`,
    email: `management-admin-${number}@example.com`,
    mobileNumber: `90500000${number}`,
  } });
}

async function staff(owner) {
  const user = await User.create({
    userName: "Management Staff",
    mobileNumber: "9060000001",
    password: "Password123",
    role: "staff",
    owner,
  });
  const login = await request(app).post("/api/auth/Login").send({
    identifier: user.mobileNumber,
    password: "Password123",
  });
  return { user, token: login.body.token };
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

describe("admin company management", () => {
  it("allows an admin to create, edit and delete only their companies", async () => {
    const owner = await admin("21");
    const other = await admin("22");
    const foreign = await Company.create({ ...buildCompanyPayload({ name: "Foreign management" }), owner: other.user._id });

    const create = await request(app).post("/api/company/register").set(auth(owner.token))
      .send(buildCompanyPayload({ name: "Managed company", owner: String(other.user._id) }));
    expect(create.status).toBe(201);
    expect(String((await Company.findById(create.body.company._id)).owner)).toBe(String(owner.user._id));

    const edit = await request(app).put(`/api/company/${create.body.company._id}`).set(auth(owner.token))
      .send({ name: "Renamed company", owner: String(other.user._id) });
    expect(edit.status).toBe(200);
    expect(edit.body.company.name).toBe("Renamed company");
    expect(String((await Company.findById(create.body.company._id)).owner)).toBe(String(owner.user._id));

    expect((await request(app).put(`/api/company/${foreign._id}`).set(auth(owner.token)).send({ name: "Stolen" })).status).toBe(404);
    expect((await request(app).delete(`/api/company/${foreign._id}`).set(auth(owner.token))).status).toBe(404);
    expect((await Company.findById(foreign._id)).name).toBe("Foreign management");

    const removable = await Company.create({ ...buildCompanyPayload({ name: "Removable company" }), owner: owner.user._id });
    expect((await request(app).delete(`/api/company/${removable._id}`).set(auth(owner.token))).status).toBe(200);
    expect(await Company.findById(removable._id)).toBeNull();
  });

  it("denies staff company mutations while preserving allocated listing and detail", async () => {
    const owner = await admin("23");
    const worker = await staff(owner.user._id);
    const assigned = await Company.create({ ...buildCompanyPayload({ name: "Assigned management" }), owner: owner.user._id });
    await UserCompanyConfig.create({ userId: worker.user._id, companyId: assigned._id });

    const create = await request(app).post("/api/company/register").set(auth(worker.token)).send(buildCompanyPayload({ name: "Staff created" }));
    const edit = await request(app).put(`/api/company/${assigned._id}`).set(auth(worker.token)).send({ name: "Staff edited" });
    const remove = await request(app).delete(`/api/company/${assigned._id}`).set(auth(worker.token));
    expect([create.status, edit.status, remove.status]).toEqual([403, 403, 403]);
    expect(create.body.message).toBe("Admin access required");
    expect((await Company.findById(assigned._id)).name).toBe("Assigned management");
    expect((await request(app).get("/api/company").set(auth(worker.token))).body.map((item) => item._id)).toEqual([String(assigned._id)]);
    expect((await request(app).get(`/api/company/${assigned._id}`).set(auth(worker.token))).status).toBe(200);

    await UserCompanyConfig.deleteOne({ userId: worker.user._id, companyId: assigned._id });
    expect((await request(app).get("/api/company").set(auth(worker.token))).body).toEqual([]);
    expect((await request(app).get(`/api/company/${assigned._id}`).set(auth(worker.token))).status).toBe(403);
    expect((await request(app).post("/api/company/register").send(buildCompanyPayload())).status).toBe(401);
  });

  it("limits Tally key viewing and emailing to the owning admin", async () => {
    sendMail.mockClear();
    const owner = await admin("24");
    const other = await admin("25");
    const worker = await staff(owner.user._id);
    const company = await Company.create({
      ...buildCompanyPayload({ name: "Tally management" }),
      owner: owner.user._id,
      tally_api_key: "tly_management_secret",
    });
    await UserCompanyConfig.create({ userId: worker.user._id, companyId: company._id });
    const path = "/api/admin/integrations/tally";
    const sendPath = `${path}/send-key`;

    expect((await request(app).get(path).query({ cmp_id: String(company._id) }).set(auth(worker.token))).status).toBe(403);
    expect((await request(app).post(sendPath).set(auth(worker.token)).send({ cmp_id: String(company._id) })).status).toBe(403);
    expect((await request(app).get(path).query({ cmp_id: String(company._id) }).set(auth(other.token))).status).toBe(403);
    expect((await request(app).post(sendPath).set(auth(other.token)).send({ cmp_id: String(company._id) })).status).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();

    const info = await request(app).get(path).query({ cmp_id: String(company._id) }).set(auth(owner.token));
    expect(info.status).toBe(200);
    expect(info.body).toEqual({ masked_key: "••••••••••••cret", status: "active" });
    expect((await request(app).get(path).query({ cmp_id: String(company._id) }).set("x-company-id", String(other.user._id)).set(auth(owner.token))).status).toBe(400);
    const sent = await request(app).post(sendPath).set(auth(owner.token)).send({ cmp_id: String(company._id) });
    expect(sent.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(owner.user.email);
    expect(sendMail.mock.calls[0][0].text).toContain("tly_management_secret");
    expect((await request(app).get(path).query({ cmp_id: String(company._id) })).status).toBe(401);
  });
});
