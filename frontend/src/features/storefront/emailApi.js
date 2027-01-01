import { apiRequest } from '../../lib/apiClient.js';

const base = (businessId) => `/businesses/${businessId}/email-settings`;

export const getEmailSettings = (businessId, signal) => apiRequest(base(businessId), { signal });
export const saveEmailSettings = (businessId, body) =>
  apiRequest(base(businessId), { method: 'PUT', body });
export const saveEmailText = (businessId, body) =>
  apiRequest(`${base(businessId)}/texts`, { method: 'PUT', body });
export const setAlertAddress = (businessId, email) =>
  apiRequest(`${base(businessId)}/address`, { method: 'POST', body: { email } });
export const previewEmail = (businessId, template, language, signal) =>
  apiRequest(`${base(businessId)}/preview?${new URLSearchParams({ template, language })}`, {
    signal,
  });
export const sendTestEmail = (businessId) =>
  apiRequest(`${base(businessId)}/test`, { method: 'POST', body: {} });
export const retryEmail = (businessId, messageId) =>
  apiRequest(`${base(businessId)}/messages/${messageId}/retry`, { method: 'POST', body: {} });
