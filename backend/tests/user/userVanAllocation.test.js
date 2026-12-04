import request from "supertest";

import app from "../../app.js";
import Company from "../../Model/CompanySchema.js";
import { Godown } from "../../Model/ProductSubDetails.js";
import User from "../../Model/UserSchema.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import { buildCompanyPayload } from "../helpers/company.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function createAdmin(number) {
  return loginAndGetAuthContext({ userOverrides: {
    userName: `Van Admin ${number}`,
    mobileNumber: `92000000${number}`,
    email: `van-admin-${number}@example.com`,
  } });
}

async function createStaff(owner, number) {
  const staff = await User.create({
    userName: `Van Staff ${number}`,
    mobileNumber: `92100000${number}`,
    password: "Password123",
    role: "staff",
    owner,
  });
  const login = await request(app).post("/api/auth/Login").send({
    identifier: staff.mobileNumber,
    password: "Password123",
  });
  return { staff, token: login.body.token };
}

async function createCompany(owner, number) {
  return Company.create({ ...buildCompanyPayload({ name: `Van Company ${number}` }), owner });
}

async function createGodown(company, owner, number) {
  return Godown.create({
    godown: `Van Godown ${number}`,
    godown_id: `van-godown-${number}`,
    cmp_id: company._id,
    Primary_user_id: owner,
  });
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

function staffVanUrl(staffId, companyId) {
  return `/api/users/staff/${staffId}/companies/${companyId}/van`;
}

function ownVanUrl(companyId) {
  return `/api/users/me/companies/${companyId}/van`;
}

describe("Van Godown allocations", () => {
  it("assigns, changes and removes a staff Van without changing company allocations", async () => {
    const admin = await createAdmin("01");
    const { staff, token: staffToken } = await createStaff(admin.user._id, "01");
    const company = await createCompany(admin.user._id, "01");
    const otherCompany = await createCompany(admin.user._id, "02");
    const first = await createGodown(company, admin.user._id, "01");
    const second = await createGodown(company, admin.user._id, "02");
    const configuration = await UserCompanyConfig.create({ userId: staff._id, companyId: company._id });
    const otherConfiguration = await UserCompanyConfig.create({ userId: staff._id, companyId: otherCompany._id });
    const url = staffVanUrl(staff._id, company._id);

    const initial = await request(app).get(url).set(auth(admin.token));
    const assigned = await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: first._id });
    const ownRead = await request(app).get(ownVanUrl(company._id)).set(auth(staffToken));
    const changed = await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: second._id });
    const removed = await request(app).delete(url).set(auth(admin.token));
    const ownAfterRemoval = await request(app).get(ownVanUrl(company._id)).set(auth(staffToken));

    expect(initial.status).toBe(200);
    expect(initial.body.vanGodownId).toBeNull();
    expect(assigned.body).toEqual({ userId: String(staff._id), companyId: String(company._id), vanGodownId: String(first._id) });
    expect(ownRead.body.vanGodownId).toBe(String(first._id));
    expect(changed.body.vanGodownId).toBe(String(second._id));
    expect(removed.body.vanGodownId).toBeNull();
    expect(ownAfterRemoval.status).toBe(200);
    expect(ownAfterRemoval.body.vanGodownId).toBeNull();
    expect((await UserCompanyConfig.findById(configuration._id)).vanGodownId).toBeNull();
    expect(await UserCompanyConfig.findById(otherConfiguration._id)).toBeTruthy();
    expect(await UserCompanyConfig.countDocuments({ userId: staff._id })).toBe(2);
    expect((await request(app).get(`/api/company/${company._id}`).set(auth(staffToken))).status).toBe(200);
  });

  it("creates an admin self-configuration only when assigning a Van", async () => {
    const admin = await createAdmin("03");
    const company = await createCompany(admin.user._id, "03");
    const godown = await createGodown(company, admin.user._id, "03");
    const replacement = await createGodown(company, admin.user._id, "04");
    const url = ownVanUrl(company._id);

    const initial = await request(app).get(url).set(auth(admin.token));
    const removedBeforeAssignment = await request(app).delete(url).set(auth(admin.token));
    expect(initial.body.vanGodownId).toBeNull();
    expect(removedBeforeAssignment.body.vanGodownId).toBeNull();
    expect(await UserCompanyConfig.countDocuments()).toBe(0);

    const assigned = await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: godown._id });
    const configuration = await UserCompanyConfig.findOne({ userId: admin.user._id, companyId: company._id });
    expect(assigned.status).toBe(200);
    expect(assigned.body.vanGodownId).toBe(String(godown._id));
    expect(configuration).toBeTruthy();

    const changed = await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: replacement._id });
    expect(changed.status).toBe(200);
    expect(changed.body.vanGodownId).toBe(String(replacement._id));
    expect((await UserCompanyConfig.findOne({ userId: admin.user._id, companyId: company._id }))._id)
      .toEqual(configuration._id);

    const removed = await request(app).delete(url).set(auth(admin.token));
    expect(removed.status).toBe(200);
    expect(removed.body.vanGodownId).toBeNull();
    expect((await UserCompanyConfig.findById(configuration._id)).vanGodownId).toBeNull();
    expect(await UserCompanyConfig.countDocuments()).toBe(1);
    expect((await request(app).get(`/api/company/${company._id}`).set(auth(admin.token))).status).toBe(200);
  });

  it("allows a staff member to manage their own Van only after company allocation", async () => {
    const admin = await createAdmin("04");
    const { staff, token: staffToken } = await createStaff(admin.user._id, "04");
    const company = await createCompany(admin.user._id, "04");
    const godown = await createGodown(company, admin.user._id, "04");
    const foreignGodown = await Godown.create({
      godown: "Foreign Van Godown 04",
      godown_id: "foreign-van-godown-04",
      cmp_id: company._id,
      Primary_user_id: new User()._id,
    });
    const url = staffVanUrl(staff._id, company._id);
    const ownUrl = ownVanUrl(company._id);

    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set(auth(staffToken))).status).toBe(403);
    expect((await request(app).get(url).set(auth(admin.token))).status).toBe(404);
    expect((await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: godown._id })).status).toBe(404);
    expect((await request(app).delete(url).set(auth(admin.token))).status).toBe(404);
    expect((await request(app).get(ownVanUrl(company._id)).set(auth(staffToken))).status).toBe(403);

    await UserCompanyConfig.create({ userId: staff._id, companyId: company._id });
    const rejectedForeignGodown = await request(app)
      .put(ownUrl)
      .set(auth(staffToken))
      .send({ vanGodownId: foreignGodown._id });
    const assigned = await request(app).put(ownUrl).set(auth(staffToken)).send({ vanGodownId: godown._id });
    const removed = await request(app).delete(ownUrl).set(auth(staffToken));

    expect(rejectedForeignGodown.status).toBe(404);
    expect(assigned.status).toBe(200);
    expect(assigned.body.vanGodownId).toBe(String(godown._id));
    expect(removed.status).toBe(200);
    expect(removed.body.vanGodownId).toBeNull();
    const savedConfiguration = await UserCompanyConfig.findOne({
      userId: staff._id,
      companyId: company._id,
    });
    expect(savedConfiguration?.vanGodownId).toBeNull();
    expect(await UserCompanyConfig.countDocuments()).toBe(1);
  });

  it("rejects foreign staff, companies and Godowns without changing an existing Van", async () => {
    const admin = await createAdmin("05");
    const otherAdmin = await createAdmin("06");
    const { staff } = await createStaff(admin.user._id, "05");
    const { staff: foreignStaff } = await createStaff(otherAdmin.user._id, "06");
    const company = await createCompany(admin.user._id, "05");
    const otherCompany = await createCompany(admin.user._id, "06");
    const foreignCompany = await createCompany(otherAdmin.user._id, "07");
    const validGodown = await createGodown(company, admin.user._id, "05");
    const wrongCompanyGodown = await createGodown(otherCompany, admin.user._id, "06");
    const wrongOwnerGodown = await createGodown(company, otherAdmin.user._id, "07");
    const configuration = await UserCompanyConfig.create({ userId: staff._id, companyId: company._id, vanGodownId: validGodown._id });
    const url = staffVanUrl(staff._id, company._id);

    expect((await request(app).get(staffVanUrl(foreignStaff._id, company._id)).set(auth(admin.token))).status).toBe(404);
    expect((await request(app).put(staffVanUrl(foreignStaff._id, company._id)).set(auth(admin.token)).send({ vanGodownId: validGodown._id })).status).toBe(404);
    expect((await request(app).get(staffVanUrl(staff._id, foreignCompany._id)).set(auth(admin.token))).status).toBe(403);
    expect((await request(app).get(ownVanUrl(foreignCompany._id)).set(auth(admin.token))).status).toBe(403);
    expect((await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: "bad-id" })).status).toBe(400);
    expect((await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: wrongCompanyGodown._id })).status).toBe(404);
    expect((await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: wrongOwnerGodown._id })).status).toBe(404);
    const conflict = await request(app).put(url).set(auth(admin.token)).send({ vanGodownId: validGodown._id, cmp_id: otherCompany._id });
    expect(conflict.status).toBe(400);
    expect(conflict.body.message).toBe("Conflicting company IDs");
    expect((await UserCompanyConfig.findById(configuration._id)).vanGodownId).toEqual(validGodown._id);
    expect(await UserCompanyConfig.countDocuments()).toBe(1);
  });
});
