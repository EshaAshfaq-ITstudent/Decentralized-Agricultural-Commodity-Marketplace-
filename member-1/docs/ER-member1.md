# ER summary (Member 1)
User 1-N Wallet | User(farmer) 1-N CommodityBatch | CommodityBatch 1-N Listing (one ACTIVE/RESERVED at a time) | User(buyer) 1-N Listing (reservedBy)
PriceRecord(crop, market, date) unique | AuditLog(actor, action, entity, entityId, txHash)
Rules: integer quantities and prices; duplicate batchCode rejected; listing requires verified batch; reservation is a guarded updateMany (no oversell).
