import UserCompanyConfig from "../Model/UserCompanyConfig.js";
import { Godown } from "../Model/ProductSubDetails.js";

function createVanGodownError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// The Van Godown always comes from the authenticated user's company setting.
// Caller-provided Godown IDs are validated against this server-side result.
export async function resolveAssignedVanGodown({ userId, cmpId, owner, session }) {
  const configuration = await UserCompanyConfig.findOne({
    userId,
    companyId: cmpId,
  })
    .select("vanGodownId")
    .session(session || null)
    .lean();

  if (!configuration?.vanGodownId) {
    throw createVanGodownError("No Van Godown is assigned to this user", 403);
  }

  const godown = await Godown.findOne({
    _id: configuration.vanGodownId,
    cmp_id: cmpId,
    Primary_user_id: owner,
  })
    .select("_id")
    .session(session || null)
    .lean();

  if (!godown) {
    throw createVanGodownError(
      "Assigned Van Godown was not found for this company",
      404,
    );
  }

  return godown._id;
}
