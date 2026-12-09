// `account` is the account the form was opened for; the API refuses the write if the session changed since.
export async function requestApi(path, body, signal, method = 'POST', account, token) {
  const response = await fetch('/api' + path, body === undefined ? {signal} : {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(account == null ? {} : {'X-Account-Id': String(account)}),
      ...(token ? {Authorization: 'Bearer ' + token} : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw Object.assign(new Error(data?.error || response.statusText), {status: response.status, data});
  }
  return response.json();
}

// Only repeat reads. A checkout or review submission must never be replayed here.
export async function readWithRetry(path, signal) {
  for (const delay of [500, 1500]) {
    try {
      return await requestApi(path, undefined, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof TypeError || [408, 500, 502, 503, 504].includes(error.status))) throw error;
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel);
        resolve();
      }, delay);
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, {once: true});
    });
  }
  return requestApi(path, undefined, signal);
}

export async function getOrder(reference, signal) {
  const response = await fetch('/api/orders/' + reference.id, {
    headers: {Authorization: 'Bearer ' + reference.token},
    signal,
  });
  if (!response.ok) throw new Error('order_unavailable');
  return response.json();
}

export function serverMessage(error) {
  const messages = {
    invalid_signup: 'Use um e-mail válido e uma senha com pelo menos 8 caracteres.',
    invalid_login: 'E-mail ou senha incorretos.',
    invalid_google_login: 'Não foi possível entrar com Google. Tente novamente.',
    google_account_conflict: 'Este e-mail já tem uma conta. Entre com e-mail e senha.',
    email_exists: 'Já existe uma conta para esse e-mail.',
    account_login_required: 'Entre na sua conta para continuar.',
    invalid_review: 'Confira a nota e o comentário.',
    profile_required: 'Adicione seu nome e sobrenome no perfil para avaliar.',
    invalid_profile: 'Confira o nome, o sobrenome e o telefone.',
    shop_on_vacation: 'Uma das lojas está em modo férias. Revise o carrinho.',
    receipt_unavailable: 'O recebimento ainda não pode ser confirmado.',
    account_changed: 'A conta mudou em outra aba. Confira os dados antes de salvar de novo.',
    review_conflict: 'Sua avaliação foi alterada em outra sessão. Confira a versão atual na lista e salve de novo para substituí-la.',
    invalid_shop: 'Confira o nome e a localização da loja.',
    shop_name_taken: 'Esse nome de loja já está em uso. Escolha outro.',
    seller_terms_required: 'Confirme que você vende peças feitas por você.',
    auth_unavailable: 'O acesso à conta está indisponível. Tente novamente.',
    try_later: 'Muitas tentativas. Aguarde um minuto e tente novamente.',
    seller_login_required: 'Sua sessão expirou. Entre como vendedor novamente.',
    invalid_listing: 'Confira os dados do anúncio e tente novamente.',
    listing_unavailable: 'Não foi possível encontrar este anúncio.',
    image_too_large: 'A foto é muito grande. Escolha uma menor.',
    photo_upload_failed: 'Não foi possível salvar a foto. Tente novamente.',
    own_listing: 'Este anúncio pertence à sua conta de vendedor.',
    invalid_checkout: 'Confira os itens e os dados de recebimento.',
    checkout_unavailable: 'Alguns itens já não estão disponíveis para compra.',
    stock_unavailable: 'O estoque mudou. Revise as quantidades do carrinho.',
    personalization_unavailable: 'A personalização não está disponível para uma das peças.',
    pickup_unavailable: 'A retirada local não está disponível para todos os itens do carrinho.',
    order_unavailable: 'Não foi possível encontrar este pedido.',
    order_method_mismatch: 'Esta ação não corresponde à forma de recebimento do pedido.',
  };
  return messages[error.message] ?? 'Não foi possível conectar ao servidor. Tente novamente.';
}
