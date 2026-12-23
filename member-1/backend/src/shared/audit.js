const prisma = require("./db");
// NFR-08: critical operations record actor, timestamp, entity id and tx reference.
module.exports = async function audit(actorId, action, entity, entityId, txHash = null) {
  await prisma.auditLog.create({ data: { actorId, action, entity, entityId: String(entityId), txHash } });
};
