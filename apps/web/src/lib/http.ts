// Placeholder. Caminhos relativos e mesma origem: sem URL base da API.
export function http(path: `/${string}`, init?: RequestInit): Promise<Response> {
  return fetch(path, { credentials: 'same-origin', ...init });
}
