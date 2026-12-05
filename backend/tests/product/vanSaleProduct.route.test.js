import request from "supertest";

import app from "../../app.js";
import Product from "../../Model/ProductSchema.js";
import { Godown } from "../../Model/ProductSubDetails.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import { createTestCompany } from "../helpers/company.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function createContext() {
  const { user, token } = await loginAndGetAuthContext();
  const company = await createTestCompany(token);
  const companyId = company.body.company._id;
  const scope = { cmp_id: companyId, Primary_user_id: user._id };
  const vanGodown = await Godown.create({ ...scope, godown: "Van One", godown_id: "VAN-1" });
  const otherGodown = await Godown.create({ ...scope, godown: "Warehouse", godown_id: "MAIN-1" });
  return { user, token, companyId, scope, vanGodown, otherGodown };
}

function getProducts(token, companyId, query = "") {
  return request(app)
    .get(`/api/product?cmp_id=${companyId}&sale_type=van_sale${query}`)
    .set("Authorization", `Bearer ${token}`);
}

describe("Van Sale product filtering", () => {
  it("filters before search, pagination and totals, preserving only assigned Godown stock rows", async () => {
    const context = await createContext();
    await UserCompanyConfig.create({
      userId: context.user._id,
      companyId: context.companyId,
      vanGodownId: context.vanGodown._id,
    });
    const visible = await Product.create({
      ...context.scope,
      product_name: "Van Zero",
      base_unit: "Nos",
      GodownList: [
        { godown: context.vanGodown._id, balance_stock: 0 },
        { godown: context.otherGodown._id, balance_stock: 40 },
      ],
    });
    const negative = await Product.create({
      ...context.scope,
      product_name: "Van Negative",
      base_unit: "Nos",
      GodownList: [{ godown: context.vanGodown._id, balance_stock: -3 }],
    });
    await Product.create({
      ...context.scope,
      product_name: "Warehouse Only",
      base_unit: "Nos",
      GodownList: [{ godown: context.otherGodown._id, balance_stock: 12 }],
    });

    const firstPage = await getProducts(context.token, context.companyId, "&limit=1&page=1");
    const searched = await getProducts(context.token, context.companyId, "&search=Negative");
    const summary = await getProducts(context.token, context.companyId, "&view=summary&for_sale=true");

    expect(firstPage.status).toBe(200);
    expect(firstPage.body).toMatchObject({ total: 2, page: 1, hasMore: true });
    expect(firstPage.body.items[0].GodownList).toHaveLength(1);
    expect(firstPage.body.items[0].GodownList[0]).toMatchObject({
      _id: String(negative.GodownList[0]._id),
      godown: String(context.vanGodown._id),
      balance_stock: -3,
      godown_name: "Van One",
    });
    expect(searched.body).toMatchObject({ total: 1, hasMore: false });
    expect(searched.body.items[0]._id).toBe(String(negative._id));
    expect(summary.body).toMatchObject({ total: 2 });
    expect(summary.body.items.find((product) => product._id === String(visible._id)).GodownList)
      .toEqual([{ _id: String(visible.GodownList[0]._id) }]);

    const allVisible = await getProducts(context.token, context.companyId);
    const zeroRow = allVisible.body.items.find((product) => product._id === String(visible._id)).GodownList[0];
    expect(zeroRow).toMatchObject({
      _id: String(visible.GodownList[0]._id),
      godown: String(context.vanGodown._id),
      balance_stock: 0,
    });
  });

  it("uses the server assignment for detail access and never exposes another Godown row", async () => {
    const context = await createContext();
    await UserCompanyConfig.create({
      userId: context.user._id,
      companyId: context.companyId,
      vanGodownId: context.vanGodown._id,
    });
    const sharedProduct = await Product.create({
      ...context.scope,
      product_name: "Shared Product",
      base_unit: "Nos",
      GodownList: [
        { godown: context.vanGodown._id, balance_stock: 1 },
        { godown: context.otherGodown._id, balance_stock: 99 },
      ],
    });
    const warehouseOnly = await Product.create({
      ...context.scope,
      product_name: "Warehouse Product",
      base_unit: "Nos",
      GodownList: [{ godown: context.otherGodown._id, balance_stock: 5 }],
    });

    const detail = await request(app)
      .get(`/api/product/${sharedProduct._id}?cmp_id=${context.companyId}&sale_type=van_sale&godown_id=${context.otherGodown._id}`)
      .set("Authorization", `Bearer ${context.token}`);
    const hidden = await request(app)
      .get(`/api/product/${warehouseOnly._id}?cmp_id=${context.companyId}&sale_type=van_sale`)
      .set("Authorization", `Bearer ${context.token}`);

    expect(detail.status).toBe(200);
    expect(detail.body.GodownList).toEqual([
      expect.objectContaining({
        _id: String(sharedProduct.GodownList[0]._id),
        godown: String(context.vanGodown._id),
        balance_stock: 1,
      }),
    ]);
    expect(hidden.status).toBe(404);
  });

  it("rejects Van Sale requests with no assigned or no longer valid Godown", async () => {
    const context = await createContext();

    const unassigned = await getProducts(context.token, context.companyId);
    expect(unassigned.status).toBe(403);
    expect(unassigned.body.message).toBe("No Van Godown is assigned to this user");

    await UserCompanyConfig.create({
      userId: context.user._id,
      companyId: context.companyId,
      vanGodownId: context.vanGodown._id,
    });
    await Godown.deleteOne({ _id: context.vanGodown._id });

    const missing = await getProducts(context.token, context.companyId);
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe("Assigned Van Godown was not found for this company");
  });
});
