import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Business, { DEFAULT_MODULES } from '../models/business.js';
import User from '../models/User.js';
import { Customer } from '../models/Customer.js';
import { Deal } from '../models/Deal.js';
import { Order } from '../models/Order.js';
import { Campaign } from '../models/Campaign.js';
import { hashPassword } from '../utils/authSecurity.js';
import { asyncHandler, AppError } from '../utils/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { assertEmail, assertObjectId, assertString } from '../utils/validation.js';
import { MODULE_CATALOG } from './businessController.js';
import { logger } from '../utils/logger.js';

const VALID_PLANS = ['starter', 'professional', 'enterprise'] as const;
const VALID_STATUSES = ['active', 'suspended', 'archived'] as const;
const VALID_MODULE_IDS = MODULE_CATALOG.map((module) => module.id);

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeModules = (value: unknown): string[] => {
  if (value === undefined) return [...DEFAULT_MODULES];
  if (!Array.isArray(value)) throw new AppError('enabledModules must be an array', 400);
  if (value.length > VALID_MODULE_IDS.length) {
    throw new AppError('enabledModules contains too many entries', 400);
  }
  const modules = value.map((item) => {
    if (typeof item !== 'string' || !VALID_MODULE_IDS.includes(item)) {
      throw new AppError(`Unknown module: ${String(item)}`, 400);
    }
    return item;
  });
  return [...new Set(modules)];
};

const normalizePlan = (value: unknown, fallback: (typeof VALID_PLANS)[number]) => {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !VALID_PLANS.includes(value as any)) {
    throw new AppError(`plan must be one of: ${VALID_PLANS.join(', ')}`, 400);
  }
  return value as (typeof VALID_PLANS)[number];
};

const normalizeStatus = (value: unknown): (typeof VALID_STATUSES)[number] => {
  if (typeof value !== 'string' || !VALID_STATUSES.includes(value as any)) {
    throw new AppError(`status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
  }
  return value as (typeof VALID_STATUSES)[number];
};

const tenantCounts = async (businessId: mongoose.Types.ObjectId) => {
  const [users, customers, deals, orders, revenueResult] = await Promise.all([
    User.countDocuments({ business: businessId }),
    Customer.countDocuments({ business: businessId }),
    Deal.countDocuments({ business: businessId }),
    Order.countDocuments({ business: businessId }),
    Order.aggregate([
      { $match: { business: businessId } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);

  return {
    users,
    customers,
    deals,
    orders,
    revenue: revenueResult[0]?.total || 0,
  };
};

/**
 * Platform-wide totals. The console is deliberately the only place that
 * aggregates across tenants, which keeps the tenant-scoped controllers free
 * of any "if platform admin" branches.
 */
export const getPlatformStats = asyncHandler(async (_req: Request, res: Response) => {
  const [
    totalBusinesses,
    activeBusinesses,
    suspendedBusinesses,
    totalUsers,
    totalCustomers,
    totalDeals,
    totalOrders,
    totalCampaigns,
    dealValueResult,
    orderValueResult,
    recentBusinesses,
  ] = await Promise.all([
    Business.countDocuments({}),
    Business.countDocuments({ status: 'active' }),
    Business.countDocuments({ status: 'suspended' }),
    User.countDocuments({ isPlatformAdmin: { $ne: true } }),
    Customer.countDocuments({}),
    Deal.countDocuments({}),
    Order.countDocuments({}),
    Campaign.countDocuments({}),
    Deal.aggregate([{ $group: { _id: null, total: { $sum: '$value' } } }]),
    Order.aggregate([{ $group: { _id: null, total: { $sum: '$amount' } } }]),
    Business.find({})
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('owner', 'name email')
      .lean(),
  ]);

  res.json({
    stats: {
      totalBusinesses,
      activeBusinesses,
      suspendedBusinesses,
      totalUsers,
      totalCustomers,
      totalDeals,
      totalOrders,
      totalCampaigns,
      pipelineValue: dealValueResult[0]?.total || 0,
      totalRevenue: orderValueResult[0]?.total || 0,
    },
    recentBusinesses: recentBusinesses.map((business: any) => ({
      _id: business._id,
      name: business.name,
      industry: business.industry,
      plan: business.plan || 'starter',
      status: business.status || 'active',
      createdAt: business.createdAt,
      owner: business.owner
        ? { name: business.owner.name, email: business.owner.email }
        : null,
    })),
  });
});

export const getModuleCatalog = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ modules: MODULE_CATALOG });
});

export const listBusinesses = asyncHandler(async (req: Request, res: Response) => {
  const pagination = parsePagination(req.query as Record<string, unknown>);
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

  const filter: Record<string, unknown> = {};
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { industry: pattern }];
  }
  if (status) {
    filter.status = normalizeStatus(status);
  }

  const [businesses, total] = await Promise.all([
    Business.find(filter)
      .populate('owner', 'name email')
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    Business.countDocuments(filter),
  ]);

  const rows = await Promise.all(
    businesses.map(async (business: any) => ({
      _id: business._id,
      name: business.name,
      industry: business.industry || 'General',
      plan: business.plan || 'starter',
      status: business.status || 'active',
      enabledModules: business.enabledModules || [],
      suspendedAt: business.suspendedAt,
      suspensionReason: business.suspensionReason,
      createdAt: business.createdAt,
      owner: business.owner
        ? { name: business.owner.name, email: business.owner.email }
        : null,
      counts: await tenantCounts(business._id),
    }))
  );

  res.json({ businesses: rows, pagination: buildPaginationMeta(total, pagination) });
});

export const getBusiness = asyncHandler(async (req: Request, res: Response) => {
  const businessId = assertObjectId(req.params.id, 'businessId');
  const business = await Business.findById(businessId)
    .populate('owner', 'name email role status lastLoginAt')
    .lean();

  if (!business) {
    throw new AppError('Workspace not found', 404);
  }

  const [counts, users] = await Promise.all([
    tenantCounts(business._id as mongoose.Types.ObjectId),
    User.find({ business: business._id })
      .select('name email role status lastLoginAt createdAt')
      .sort({ createdAt: 1 })
      .lean(),
  ]);

  res.json({ business, counts, users });
});

export const createBusiness = asyncHandler(async (req: Request, res: Response) => {
  const companyName = assertString(req.body.companyName ?? req.body.name, 'companyName', {
    min: 1,
    max: 160,
  }) as string;
  const adminEmail = assertEmail(req.body.adminEmail ?? req.body.email, 'adminEmail');
  const adminPassword = req.body.adminPassword ?? req.body.password;
  const adminName = assertString(req.body.adminName, 'adminName', {
    optional: true,
    max: 120,
  });

  if (typeof adminPassword !== 'string' || adminPassword.length < 8) {
    throw new AppError('adminPassword must be at least 8 characters long', 400);
  }
  if (adminPassword.length > 200) {
    throw new AppError('adminPassword must be at most 200 characters long', 400);
  }

  const industry = assertString(req.body.industry, 'industry', {
    optional: true,
    max: 120,
  }) || 'General';
  const currency = assertString(req.body.currency, 'currency', {
    optional: true,
    max: 8,
  }) || 'INR';
  const plan = normalizePlan(req.body.plan, 'starter');
  const enabledModules = normalizeModules(req.body.enabledModules);

  const existingUser = await User.findOne({ email: adminEmail }).select('_id');
  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  const passwordHash = await hashPassword(adminPassword);

  /**
   * The user is created first because the business document requires an
   * owner. If the business insert then fails, the orphan user is removed so a
   * retry with the same email is not blocked forever.
   */
  const user = new User({
    name: adminName || companyName,
    email: adminEmail,
    password: passwordHash,
    role: 'admin',
    status: 'active',
    isEmailVerified: true,
    isPlatformAdmin: false,
  });
  await user.save();

  let business: any;
  try {
    business = new Business({
      name: companyName,
      industry,
      status: 'active',
      plan,
      owner: user._id,
      users: [user._id],
      enabledModules,
      settings: { currency, customFields: [] },
    });
    await business.save();
  } catch (error) {
    await User.deleteOne({ _id: user._id });
    throw error;
  }

  user.business = business._id;
  await user.save();

  logger.info('Platform provisioned a workspace', {
    businessId: business._id,
    adminUserId: user._id,
    plan,
    service: 'platformController',
  });

  res.status(201).json({
    message: 'Workspace created successfully',
    business: {
      id: business._id,
      name: business.name,
      industry: business.industry,
      status: business.status,
      plan: business.plan,
      enabledModules: business.enabledModules,
      settings: business.settings,
    },
    admin: { id: user._id, name: user.name, email: user.email, role: user.role },
  });
});

export const updateBusiness = asyncHandler(async (req: Request, res: Response) => {
  const businessId = assertObjectId(req.params.id, 'businessId');
  const business = await Business.findById(businessId);
  if (!business) {
    throw new AppError('Workspace not found', 404);
  }

  if (req.body.name !== undefined) {
    business.name = assertString(req.body.name, 'name', { min: 1, max: 160 }) as string;
  }
  if (req.body.industry !== undefined) {
    business.industry = assertString(req.body.industry, 'industry', {
      optional: true,
      max: 120,
    });
  }
  if (req.body.plan !== undefined) {
    business.plan = normalizePlan(req.body.plan, 'starter');
  }
  if (req.body.status !== undefined) {
    const status = normalizeStatus(req.body.status);
    business.status = status;
    if (status === 'suspended') business.suspendedAt = new Date();
    else business.suspendedAt = undefined;
  }
  if (req.body.suspensionReason !== undefined) {
    business.suspensionReason = assertString(req.body.suspensionReason, 'suspensionReason', {
      optional: true,
      max: 500,
    });
  }
  if (req.body.enabledModules !== undefined) {
    business.enabledModules = normalizeModules(req.body.enabledModules);
  }
  if (req.body.currency !== undefined) {
    const currency = assertString(req.body.currency, 'currency', { max: 8 }) as string;
    business.settings = { ...(business.settings || {}), currency };
    business.markModified('settings');
  }

  await business.save();

  logger.info('Platform updated a workspace', {
    businessId: business._id,
    service: 'platformController',
  });

  res.json({ message: 'Workspace updated successfully', business });
});

export const suspendBusiness = asyncHandler(async (req: Request, res: Response) => {
  const businessId = assertObjectId(req.params.id, 'businessId');
  const reason = assertString(req.body.reason, 'reason', { optional: true, max: 500 });

  const business = await Business.findByIdAndUpdate(
    businessId,
    { $set: { status: 'suspended', suspendedAt: new Date(), suspensionReason: reason } },
    { new: true }
  );

  if (!business) {
    throw new AppError('Workspace not found', 404);
  }

  logger.warn('Platform suspended a workspace', {
    businessId: business._id,
    reason,
    service: 'platformController',
  });

  res.json({ message: 'Workspace suspended', business });
});

export const activateBusiness = asyncHandler(async (req: Request, res: Response) => {
  const businessId = assertObjectId(req.params.id, 'businessId');

  const business = await Business.findByIdAndUpdate(
    businessId,
    { $set: { status: 'active' }, $unset: { suspendedAt: 1, suspensionReason: 1 } },
    { new: true }
  );

  if (!business) {
    throw new AppError('Workspace not found', 404);
  }

  logger.info('Platform reactivated a workspace', {
    businessId: business._id,
    service: 'platformController',
  });

  res.json({ message: 'Workspace activated', business });
});

/**
 * Deletes a tenant and every record that belongs to it. This is a destructive
 * support operation, so it deliberately uses the raw collection list rather
 * than a hand-maintained list of models that would silently miss a new model.
 */
export const deleteBusiness = asyncHandler(async (req: Request, res: Response) => {
  const businessId = assertObjectId(req.params.id, 'businessId');
  const business = await Business.findById(businessId);
  if (!business) {
    throw new AppError('Workspace not found', 404);
  }

  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError('Database connection is not ready', 503);
  }

  const businessObjectId = new mongoose.Types.ObjectId(businessId);
  const userIds = await User.find({ business: businessObjectId }).distinct('_id');

  const collections = await db.listCollections().toArray();
  for (const entry of collections) {
    const name = entry.name;
    if (name === 'businesses' || name === 'users' || name.startsWith('system.')) continue;
    await db
      .collection(name)
      .deleteMany({ business: businessObjectId })
      .catch(() => undefined);
  }

  if (userIds.length > 0) {
    await db
      .collection('refreshsessions')
      .deleteMany({
        $or: [{ user: { $in: userIds } }, { userId: { $in: userIds } }],
      })
      .catch(() => undefined);
  }

  await User.deleteMany({ business: businessObjectId });
  await Business.deleteOne({ _id: businessObjectId });

  logger.warn('Platform deleted a workspace and all of its data', {
    businessId,
    deletedUsers: userIds.length,
    service: 'platformController',
  });

  res.json({
    message: 'Workspace and all tenant data deleted',
    deleted: { users: userIds.length },
  });
});

export default {
  getPlatformStats,
  getModuleCatalog,
  listBusinesses,
  getBusiness,
  createBusiness,
  updateBusiness,
  suspendBusiness,
  activateBusiness,
  deleteBusiness,
};
