import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { requirePlatformAdmin } from '../middleware/platformAdmin.js';
import {
  activateBusiness,
  createBusiness,
  deleteBusiness,
  getBusiness,
  getModuleCatalog,
  getPlatformStats,
  listBusinesses,
  suspendBusiness,
  updateBusiness,
} from '../controllers/platformController.js';

const router = express.Router();

/**
 * Every route in this router is cross-tenant. Authentication is mandatory and
 * the platform administrator capability is checked before any handler runs.
 */
router.use(protect, requirePlatformAdmin);

router.get('/stats', getPlatformStats);
router.get('/modules', getModuleCatalog);

router.get('/businesses', listBusinesses);
router.post('/businesses', createBusiness);
router.get('/businesses/:id', getBusiness);
router.patch('/businesses/:id', updateBusiness);
router.put('/businesses/:id', updateBusiness);
router.post('/businesses/:id/suspend', suspendBusiness);
router.post('/businesses/:id/activate', activateBusiness);
router.delete('/businesses/:id', deleteBusiness);

export default router;
