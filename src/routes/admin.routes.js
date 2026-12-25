import { Router } from "express";
import { checkAuthentication, requireRole } from "../middlewares/auth.js";
import { validateBody } from "../middlewares/validateDto.middleware.js";
import {
  validateAddStock,
  validateUpdateStock,
  validateUpsertStockHistory,
  validateUpdateAdminRole,
} from "../validation/jsonSchema.js";
import {
  verifyAdminSession,
  getAllAdmins,
  updateUserAdminRole,
  getDashboardStats,
  getAllInquiries,
  toggleBanUser,
  getRecentUsers,
  addStock,
  getStockByName,
  getAllStocks,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  analyzeOrder,
  getAllUsers,
  updateStock,
  getAdminLogs,
  getAllTransactions,
  getAllWithdrawals,
  rejectWithdrawal,
  approveWithdrawal,
  getDecryptedBankDetails,
  markWithdrawalComplete,
  manualRefundWithdrawal,
  syncWithdrawalStatus,
  getAdminStockHistory,
  upsertStockPriceHistory,
  deleteAdminStockHistoryPoint
} from "../controllers/admin.controller.js";

import {
  getUsersReport,
  getUserActivityReport,
  approveAccountClosure,
  rejectAccountClosure,
  reactivateAccount
} from "../controllers/reports.controller.js";

const adminRouter = Router();

// Baseline gate: both Super Admin ("admin") and Executive Admin ("executive_admin") may enter admin routes.
// High-risk routes below additionally enforce requireRole("admin") (Super Admin ONLY).
adminRouter.use(checkAuthentication);
adminRouter.use(requireRole("admin", "executive_admin"));

// ==================== DASHBOARD ====================
adminRouter.get("/verify", verifyAdminSession);
adminRouter.get("/stats", getDashboardStats);

// ==================== ADMIN MANAGEMENT (SUPER ADMIN ONLY) ====================
adminRouter.get("/admins", requireRole("admin"), getAllAdmins);
adminRouter.patch(
  "/admins/:userId/role",
  requireRole("admin"),
  validateBody(validateUpdateAdminRole),
  updateUserAdminRole
);

// ==================== USERS ====================
adminRouter.get("/users", getAllUsers);
adminRouter.get("/users/recent", getRecentUsers);
adminRouter.patch("/users/:userId/toggle-ban", requireRole("admin"), toggleBanUser);

// ==================== INQUIRIES ====================
adminRouter.get("/inquiries", getAllInquiries);

// ==================== STOCKS ====================
adminRouter.get("/stocks", getAllStocks);
adminRouter.get("/stocks/:stockId/history", getAdminStockHistory);
adminRouter.post("/stocks/:stockId/history", requireRole("admin"), validateBody(validateUpsertStockHistory), upsertStockPriceHistory);
adminRouter.delete("/stocks/:stockId/history/:historyId", requireRole("admin"), deleteAdminStockHistoryPoint);
adminRouter.get("/stocks/:name", getStockByName);
adminRouter.post("/stocks", requireRole("admin"), validateBody(validateAddStock), addStock);
adminRouter.patch("/stocks/:stockId", requireRole("admin"), validateBody(validateUpdateStock), updateStock);

// ==================== LOGS (SUPER ADMIN ONLY) ====================
adminRouter.get("/logs", requireRole("admin"), getAdminLogs);

// ==================== ORDERS (EXECUTIVE & SUPER ADMIN) ====================
adminRouter.get("/orders", getAllOrders);
adminRouter.get("/orders/:orderId", getOrderById);
adminRouter.get("/orders/:orderId/analyze", analyzeOrder);
adminRouter.patch("/orders/:orderId", updateOrderStatus);

// ==================== TRANSACTIONS ====================
adminRouter.get("/transactions", getAllTransactions);

// ==================== WITHDRAWALS (MAKER-CHECKER: SUPER ADMIN ONLY EXECUTES PAYOUTS) ====================
adminRouter.get("/withdrawals", getAllWithdrawals);
adminRouter.get("/withdrawals/:id/bank-details", requireRole("admin"), getDecryptedBankDetails);
adminRouter.patch("/withdrawals/:id/reject", requireRole("admin"), rejectWithdrawal);
adminRouter.patch("/withdrawals/:id/approve", requireRole("admin"), approveWithdrawal);
adminRouter.patch("/withdrawals/:id/mark-complete", requireRole("admin"), markWithdrawalComplete);
adminRouter.patch("/withdrawals/:id/manual-refund", requireRole("admin"), manualRefundWithdrawal);
adminRouter.post("/withdrawals/:id/sync-status", syncWithdrawalStatus);

// ==================== REPORTS & CLOSURE (CLOSURE SUPER ADMIN ONLY) ====================
adminRouter.get("/reports/users", getUsersReport);
adminRouter.get("/reports/users/:id/activity", getUserActivityReport);
adminRouter.patch("/users/:id/approve-closure", requireRole("admin"), approveAccountClosure);
adminRouter.patch("/users/:id/reject-closure", requireRole("admin"), rejectAccountClosure);
adminRouter.patch("/users/:id/reactivate", requireRole("admin"), reactivateAccount);

export default adminRouter;
