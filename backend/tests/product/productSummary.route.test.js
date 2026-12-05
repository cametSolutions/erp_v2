import request from "supertest";

import app from "../../app.js";
import Product from "../../Model/ProductSchema.js";
import { Brand, Category, Godown } from "../../Model/ProductSubDetails.js";
import { createTestCompany } from "../helpers/company.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function createContext(loginOptions = {}) {
  const { user, token } = await loginAndGetAuthContext(loginOptions);
  const company = await createTestCompany(token);
  const companyId = company.body.company._id;
  return { token, companyId, scope: { cmp_id: companyId, Primary_user_id: user._id } };
}

function list(token, companyId, query = "") {
  return request(app)
    .get(`/api/product?cmp_id=${companyId}${query}`)
    .set("Authorization", `Bearer ${token}`);
}

describe("GET /api/product?view=summary", () => {
  it("returns only list fields while the default response stays complete", async () => {
    const { token, companyId, scope } = await createContext();
    const brand = await Brand.create({ ...scope, brand: "Acme", brand_id: "B1" });
    const category = await Category.create({ ...scope, category: "Parts", category_id: "C1" });
    const godown = await Godown.create({ ...scope, godown: "Main", godown_id: "G1" });
    const created = await Product.create({
      ...scope, product_name: "Alpha", product_code: "A1", product_source: "manual",
      base_unit: "Nos", brand: brand._id, category: category._id,
      hsn_code: "8471", cgst: 9, sgst: 9, igst: 18,
      priceLevels: [{ priceRate: 100 }],
      GodownList: [{ godown: godown._id, balance_stock: 5, batch: "Batch 1" }],
    });

    const summary = await list(token, companyId, "&view=summary");
    expect(summary.status).toBe(200);
    expect(summary.body.items[0]).toMatchObject({
      _id: String(created._id), product_name: "Alpha", product_code: "A1",
      product_source: "manual", base_unit: "Nos",
      brand: { brand: "Acme" }, category: { category: "Parts" },
    });
    expect(summary.body.items[0]).not.toHaveProperty("GodownList");
    for (const field of ["priceLevels", "cgst", "hsn_code", "Primary_user_id", "purchase_price"]) {
      expect(summary.body.items[0]).not.toHaveProperty(field);
    }

    const saleSummary = await list(token, companyId, "&view=summary&for_sale=true");
    expect(saleSummary.status).toBe(200);
    expect(saleSummary.body.items[0].GodownList).toEqual([{ _id: String(created.GodownList[0]._id) }]);
    const full = await list(token, companyId);
    expect(full.body.items[0].priceLevels).toHaveLength(1);
    expect(full.body.items[0].GodownList[0].balance_stock).toBe(5);
    const summaryBytes = Buffer.byteLength(JSON.stringify(summary.body));
    const fullBytes = Buffer.byteLength(JSON.stringify(full.body));
    expect(summaryBytes).toBeLessThan(fullBytes);
    console.info(`Product list fixture response: summary ${summaryBytes} bytes; full ${fullBytes} bytes`);
  });

  it("keeps company scope, search, filters, paging and Sale stock filtering", async () => {
    const { token, companyId, scope } = await createContext();
    const other = await createContext({ userOverrides: {
      userName: "Other product owner", email: "product-summary-other@example.com",
      mobileNumber: "9000007721",
    } });
    const brand = await Brand.create({ ...scope, brand: "Acme", brand_id: "B2" });
    const godown = await Godown.create({ ...scope, godown: "Main", godown_id: "G2" });
    const makeProduct = (name, extra = {}) => ({
      ...scope, product_name: name, base_unit: "Nos", brand: brand._id,
      hsn_code: "8471", ...extra,
    });
    await Product.create([
      makeProduct("Alpha", { GodownList: [{ godown: godown._id, balance_stock: 0 }] }),
      makeProduct("Beta"),
      makeProduct("Gamma", { GodownList: [
        { godown: godown._id, balance_stock: 1 },
        { godown: godown._id, balance_stock: 2 },
        { godown: godown._id, balance_stock: 3 },
      ] }),
      makeProduct("Outside", { ...other.scope }),
    ]);

    const first = await list(token, companyId, "&view=summary&limit=1&page=1");
    expect(first.body).toMatchObject({ total: 3, page: 1, hasMore: true });
    expect(first.body.items.map((item) => item.product_name)).toEqual(["Alpha"]);
    const search = await list(token, companyId, "&view=summary&search=Beta");
    expect(search.body.items.map((item) => item.product_name)).toEqual(["Beta"]);
    const filtered = await list(token, companyId, `&view=summary&brand=${brand._id}&for_sale=true`);
    expect(filtered.body.items.map((item) => item.product_name)).toEqual(["Alpha", "Gamma"]);
    expect(filtered.body.items[1].GodownList).toHaveLength(2);
  });
});
