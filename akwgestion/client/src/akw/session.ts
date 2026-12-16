let csrfToken: string | null = null;

export function setAkwCsrf(token: string | null | undefined) {
  csrfToken = token || null;
}

export function getAkwCsrf() {
  return csrfToken;
}

export function clearAkwSession() {
  csrfToken = null;
}

export function akwCsrfHeaders() {
  return csrfToken ? { "x-akw-csrf": csrfToken } : {};
}
