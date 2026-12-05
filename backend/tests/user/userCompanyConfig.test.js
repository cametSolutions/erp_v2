import request from "supertest";

import app from "../../app.js";
import Company from "../../Model/CompanySchema.js";
import User from "../../Model/UserSchema.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import { loginAndGetAuthContext } from "../helpers/user.js";
import { buildCompanyPayload } from "../helpers/company.js";

async function createAdmin(number) {
  return loginAndGetAuthContext({
    userOverrides: {
      userName: `Admin ${number}`,
      mobileNumber: `90000000${number}`,
      email: `admin-${number}@example.com`,
    },
  });
}

async function createStaff(owner, number) {
  return User.create({
    userName: `Staff ${number}`,
    mobileNumber: `91111111${number}`,
    password: "Password123",
    role: "staff",
    owner,
  });
}

async function createCompany(owner, number) {
  return Company.create({
    ...buildCompanyPayload({ name: `Company ${number}` }),
    owner,
  });
}

function allocationUrl(staffId) {
  return `/api/users/staff/${staffId}/companies`;
}

describe("staff company allocations", () => {
  it("allocates, lists, and revokes an owned company", async () => {
    const admin = await createAdmin("01");
    const staff = await createStaff(admin.user._id, "01");
    const company = await createCompany(admin.user._id, "01");
    const auth = { Authorization: `Bearer ${admin.token}` };

    const allocated = await request(app)
      .post(allocationUrl(staff._id))
      .set(auth)
      .send({ companyId: String(company._id), vanGodownId: String(new User()._id) });
    const listed = await request(app).get(allocationUrl(staff._id)).set(auth);
    const revoked = await request(app)
      .delete(`${allocationUrl(staff._id)}/${company._id}`)
      .set(auth);
    const empty = await request(app).get(allocationUrl(staff._id)).set(auth);

    expect(allocated.status).toBe(201);
    expect(allocated.body).toMatchObject({
      userId: String(staff._id),
      companyId: String(company._id),
      vanGodownId: null,
    });
    expect(allocated.body.createdAt).toBeTruthy();
    expect(allocated.body.updatedAt).toBeTruthy();
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(revoked.status).toBe(200);
    expect(empty.body).toEqual([]);
  });

  it("preserves an existing configuration on repeat allocation", async () => {
    const admin = await createAdmin("02");
    const staff = await createStaff(admin.user._id, "02");
    const company = await createCompany(admin.user._id, "02");
    const godownId = new User()._id;
    const existing = await UserCompanyConfig.create({
      userId: staff._id,
      companyId: company._id,
      vanGodownId: godownId,
    });

    const response = await request(app)
      .post(allocationUrl(staff._id))
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ companyId: String(company._id) });
    const saved = await UserCompanyConfig.findOne({ userId: staff._id, companyId: company._id });

    expect(response.status).toBe(200);
    expect(response.body._id).toBe(String(existing._id));
    expect(String(saved.vanGodownId)).toBe(String(godownId));
    expect(saved.updatedAt.getTime()).toBe(existing.updatedAt.getTime());
    expect(await UserCompanyConfig.countDocuments({ userId: staff._id })).toBe(1);
  });

  it("rejects duplicate user and company rows at the database level", async () => {
    const admin = await createAdmin("03");
    const staff = await createStaff(admin.user._id, "03");
    const company = await createCompany(admin.user._id, "03");
    await UserCompanyConfig.init();
    await UserCompanyConfig.create({ userId: staff._id, companyId: company._id });

    await expect(
      UserCompanyConfig.create({ userId: staff._id, companyId: company._id }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("rejects staff callers, foreign staff, and foreign companies", async () => {
    const admin = await createAdmin("04");
    const otherAdmin = await createAdmin("05");
    const staff = await createStaff(admin.user._id, "04");
    const otherStaff = await createStaff(otherAdmin.user._id, "05");
    const ownedCompany = await createCompany(admin.user._id, "04");
    const otherCompany = await createCompany(otherAdmin.user._id, "05");
    const staffLogin = await request(app).post("/api/auth/Login").send({
      identifier: staff.mobileNumber,
      password: "Password123",
    });
    const url = allocationUrl(staff._id);
    const adminAuth = { Authorization: `Bearer ${admin.token}` };
    const staffAuth = { Authorization: `Bearer ${staffLogin.body.token}` };

    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set(staffAuth)).status).toBe(403);
    expect((await request(app).post(url).set(staffAuth).send({ companyId: ownedCompany._id })).status).toBe(403);
    expect((await request(app).delete(`${url}/${ownedCompany._id}`).set(staffAuth)).status).toBe(403);
    expect((await request(app).get(allocationUrl(otherStaff._id)).set(adminAuth)).status).toBe(404);
    expect((await request(app).post(allocationUrl(otherStaff._id)).set(adminAuth).send({ companyId: ownedCompany._id })).status).toBe(404);
    expect((await request(app).post(url).set(adminAuth).send({ companyId: otherCompany._id })).status).toBe(404);
    expect((await request(app).delete(`${url}/${otherCompany._id}`).set(adminAuth)).status).toBe(404);
    expect(await UserCompanyConfig.countDocuments()).toBe(0);
  });

  it("rejects invalid ids and does not expose stale foreign allocations", async () => {
    const admin = await createAdmin("06");
    const otherAdmin = await createAdmin("07");
    const staff = await createStaff(admin.user._id, "06");
    const otherCompany = await createCompany(otherAdmin.user._id, "07");
    await UserCompanyConfig.create({ userId: staff._id, companyId: otherCompany._id });
    const auth = { Authorization: `Bearer ${admin.token}` };

    expect((await request(app).get(allocationUrl("bad-id")).set(auth)).status).toBe(400);
    expect((await request(app).post(allocationUrl(staff._id)).set(auth).send({ companyId: "bad-id" })).status).toBe(400);
    expect((await request(app).delete(`${allocationUrl(staff._id)}/bad-id`).set(auth)).status).toBe(400);
    const list = await request(app).get(allocationUrl(staff._id)).set(auth);
    expect(list.status).toBe(200);
    expect(list.body).toEqual([]);
  });

  it("does not expose unassigned companies to staff", async () => {
    const admin = await createAdmin("08");
    const staff = await createStaff(admin.user._id, "08");
    const company = await createCompany(admin.user._id, "08");
    const staffLogin = await request(app).post("/api/auth/Login").send({
      identifier: staff.mobileNumber,
      password: "Password123",
    });

    const response = await request(app)
      .get("/api/company")
      .set("Authorization", `Bearer ${staffLogin.body.token}`);

    expect(await UserCompanyConfig.countDocuments()).toBe(0);
    expect(response.status).toBe(200);
    expect(response.body.map((item) => item._id)).not.toContain(String(company._id));
  });
});
