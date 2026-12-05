import request from "supertest";

import app from "../../app.js";
import Company from "../../Model/CompanySchema.js";
import User from "../../Model/UserSchema.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import { getAccessibleCompanyIds, applyTransactionCreatorScope } from "../../utils/authScope.js";
import { buildCompanyPayload } from "../helpers/company.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function createAdmin(number) {
  return loginAndGetAuthContext({
    userOverrides: {
      userName: `Access Admin ${number}`,
      mobileNumber: `90100000${number}`,
      email: `access-admin-${number}@example.com`,
    },
  });
}

async function createCompany(owner, number) {
  return Company.create({
    ...buildCompanyPayload({ name: `Access Company ${number}` }),
    owner,
  });
}

async function createStaff(owner, number) {
  const user = await User.create({
    userName: `Access Staff ${number}`,
    mobileNumber: `90200000${number}`,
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

function withToken(token) {
  return { Authorization: `Bearer ${token}` };
}

describe("core company access", () => {
  it("keeps every owned company available to its admin without allocations", async () => {
    const admin = await createAdmin("01");
    const first = await createCompany(admin.user._id, "01");
    const second = await createCompany(admin.user._id, "02");
    const otherAdmin = await createAdmin("02");
    const foreign = await createCompany(otherAdmin.user._id, "03");

    const list = await request(app).get("/api/company").set(withToken(admin.token));
    const detail = await request(app).get(`/api/company/${first._id}`).set(withToken(admin.token));
    const probe = await request(app)
      .get("/api/system/reachability")
      .query({ cmp_id: String(second._id) })
      .set(withToken(admin.token));
    const foreignDetail = await request(app).get(`/api/company/${foreign._id}`).set(withToken(admin.token));

    expect(list.status).toBe(200);
    expect(list.body.map((item) => item._id).sort()).toEqual([String(first._id), String(second._id)].sort());
    expect(detail.status).toBe(200);
    expect(probe.status).toBe(204);
    expect(foreignDetail.status).toBe(404);
    expect((await getAccessibleCompanyIds({ user: { id: String(admin.user._id), role: "admin" } })).map(String).sort())
      .toEqual([String(first._id), String(second._id)].sort());
  });

  it("returns an empty list and 403 for staff with no allocations", async () => {
    const admin = await createAdmin("03");
    const staff = await createStaff(admin.user._id, "03");
    const company = await createCompany(admin.user._id, "04");

    const list = await request(app).get("/api/company").set(withToken(staff.token));
    const detail = await request(app).get(`/api/company/${company._id}`).set(withToken(staff.token));
    const probe = await request(app)
      .get("/api/system/reachability")
      .query({ cmp_id: String(company._id) })
      .set(withToken(staff.token));

    expect(list.status).toBe(200);
    expect(list.body).toEqual([]);
    expect(detail.status).toBe(403);
    expect(probe.status).toBe(403);
    expect(await getAccessibleCompanyIds({ user: { id: String(staff.user._id), owner: String(admin.user._id), role: "staff" } }))
      .toEqual([]);
  });

  it("allows assigned companies, then denies access immediately after revocation", async () => {
    const admin = await createAdmin("04");
    const staff = await createStaff(admin.user._id, "04");
    const assigned = await createCompany(admin.user._id, "05");
    const unassigned = await createCompany(admin.user._id, "06");
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: assigned._id });

    const list = await request(app).get("/api/company").set(withToken(staff.token));
    const detail = await request(app).get(`/api/company/${assigned._id}`).set(withToken(staff.token));
    const probe = await request(app)
      .get("/api/system/reachability")
      .query({ cmp_id: String(assigned._id) })
      .set(withToken(staff.token));
    const denied = await request(app).get(`/api/company/${unassigned._id}`).set(withToken(staff.token));

    expect(list.body.map((item) => item._id)).toEqual([String(assigned._id)]);
    expect(detail.status).toBe(200);
    expect(probe.status).toBe(204);
    expect(denied.status).toBe(403);
    expect((await getAccessibleCompanyIds({ user: { id: String(staff.user._id), owner: String(admin.user._id), role: "staff" } })).map(String))
      .toEqual([String(assigned._id)]);
    expect(applyTransactionCreatorScope({ user: { id: String(staff.user._id), role: "staff" } }, { cmp_id: assigned._id }).created_by)
      .toEqual(staff.user._id);

    await UserCompanyConfig.deleteOne({ userId: staff.user._id, companyId: assigned._id });
    const afterList = await request(app).get("/api/company").set(withToken(staff.token));
    const afterDetail = await request(app).get(`/api/company/${assigned._id}`).set(withToken(staff.token));
    const afterProbe = await request(app)
      .get("/api/system/reachability")
      .query({ cmp_id: String(assigned._id) })
      .set(withToken(staff.token));
    const deniedOfflineCreate = await request(app)
      .post("/api/sale-orders")
      .set(withToken(staff.token))
      .send({ cmp_id: String(assigned._id), creation_source: "offline" });
    expect(afterList.body).toEqual([]);
    expect(afterDetail.status).toBe(403);
    expect(afterProbe.status).toBe(403);
    expect(deniedOfflineCreate.status).toBe(403);
    expect(deniedOfflineCreate.body).toMatchObject({
      code: "SALE_ORDER_ACCESS_REQUIRED",
      category: "access_required",
    });
  });

  it("does not trust an allocation for another admin's company", async () => {
    const admin = await createAdmin("05");
    const otherAdmin = await createAdmin("06");
    const staff = await createStaff(admin.user._id, "05");
    const foreign = await createCompany(otherAdmin.user._id, "07");
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: foreign._id });

    const list = await request(app).get("/api/company").set(withToken(staff.token));
    const detail = await request(app).get(`/api/company/${foreign._id}`).set(withToken(staff.token));
    const probe = await request(app)
      .get("/api/system/reachability")
      .query({ cmp_id: String(foreign._id) })
      .set(withToken(staff.token));

    expect(list.body).toEqual([]);
    expect(detail.status).toBe(403);
    expect(probe.status).toBe(403);
    expect(await getAccessibleCompanyIds({ user: { id: String(staff.user._id), owner: String(admin.user._id), role: "staff" } }))
      .toEqual([]);
  });

  it("rejects conflicting IDs before an admin or staff reaches a company route", async () => {
    const admin = await createAdmin("07");
    const staff = await createStaff(admin.user._id, "07");
    const first = await createCompany(admin.user._id, "08");
    const second = await createCompany(admin.user._id, "09");
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: first._id });

    for (const token of [admin.token, staff.token]) {
      const queryConflict = await request(app)
        .get("/api/system/reachability")
        .query({ cmp_id: String(first._id), cmpId: String(second._id) })
        .set(withToken(token));
      const headerConflict = await request(app)
        .get("/api/system/reachability")
        .query({ cmp_id: String(first._id) })
        .set(withToken(token))
        .set("x-company-id", String(second._id));
      const bodyConflict = await request(app)
        .post("/api/sale-orders")
        .query({ cmp_id: String(second._id) })
        .set(withToken(token))
        .send({ cmp_id: String(first._id) });
      const detailConflict = await request(app)
        .get(`/api/company/${first._id}`)
        .query({ cmp_id: String(second._id) })
        .set(withToken(token));

      expect(queryConflict.status).toBe(400);
      expect(headerConflict.status).toBe(400);
      expect(bodyConflict.status).toBe(400);
      expect(detailConflict.status).toBe(400);
      expect(queryConflict.body.message).toBe("Conflicting company IDs");
      expect(headerConflict.body.message).toBe("Conflicting company IDs");
      expect(bodyConflict.body.code).toBe("SALE_ORDER_METADATA_INVALID");
      expect(detailConflict.body.message).toBe("Conflicting company IDs");
    }
  });
});
