import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { returnAfterSignIn, takeReturn } from '../core/return-to';

export const authGuard: CanActivateFn = async () => {
  const router = inject(Router);
  if (await inject(AuthService).check()) {
    // Every way of signing in ends here, so an invite link opened before it carries on from here.
    const url = takeReturn();
    return url ? router.parseUrl(url) : true;
  }
  return router.parseUrl('/public/login');
};

/** An invite link: signed out, the sign-in page comes first and leads back to it. */
export const joinGuard: CanActivateFn = async (route) => {
  const router = inject(Router);
  if (await inject(AuthService).check()) {
    return true;
  }
  returnAfterSignIn(`/join/${route.paramMap.get('code')}`);
  return router.parseUrl('/public/login');
};
