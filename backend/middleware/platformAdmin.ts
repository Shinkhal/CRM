import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errorHandler.js';

/**
 * Guards the cross-tenant platform console. `protect` has already loaded the
 * fresh user document and resolved the allow list, so this is a cheap check.
 */
export const requirePlatformAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  if (!req.user?.isPlatformAdmin) {
    return next(new AppError('Platform administrator access required', 403));
  }
  next();
};

export default requirePlatformAdmin;
