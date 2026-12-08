export const seed = [
  ['Tigela Maré de Cabo Branco', 'Barro de Sol', 'João Pessoa', 'Cerâmica', 68, '0% 0%', '#ea9d91', 'Tigela torneada à mão com esmalte verde-mar, inspirada nas águas de Cabo Branco.', 'Trabalho com barro e esmaltes inspirados nas cores do litoral de João Pessoa.'],
  ['Bolsa de crochê Ipanema', 'Trama Carioca', 'Rio de Janeiro', 'Crochê', 95, '50% 0%', '#f5ce6e', 'Bolsa de praia em crochê de algodão amarelo e turquesa, com alças curtas.', 'Faço bolsas de algodão em pequenas séries, inspiradas nas cores das praias cariocas.'],
  ['Brincos Flor de Escama', 'Estúdio Maré Mansa', 'João Pessoa', 'Acessórios', 42, '100% 0%', '#344d67', 'Brincos florais com escamas de peixe reaproveitadas. A peça se inspira nas biojoias da Praia da Penha.', 'Faço acessórios com materiais reaproveitados, em diálogo com o artesanato do litoral paraibano.'],
  ['Dupla de xícaras Copacabana', 'Oficina Orla', 'Rio de Janeiro', 'Cerâmica', 78, '0% 100%', '#99bcc5', 'Duas xícaras de cerâmica pintadas à mão com as ondas em preto e branco do calçadão de Copacabana.', 'Reinterpreto detalhes da cidade em pequenas peças de cerâmica para o dia a dia.'],
  ['Bolsa pequena Arpoador', 'Trama Carioca', 'Rio de Janeiro', 'Crochê', 52, '50% 100%', '#e9a8b9', 'Bolsa pequena de algodão com zíper e listras em coral, pêssego e lilás, inspiradas no pôr do sol do Arpoador.', 'Faço bolsas de algodão em pequenas séries, inspiradas nas cores das praias cariocas.'],
  ['Cesto de sisal Duna', 'Fibra da Penha', 'João Pessoa', 'Decoração', 110, '100% 100%', '#99a47d', 'Cesto raso de sisal trançado à mão, com a textura e a cor natural da fibra.', 'Trabalho com fibras naturais em João Pessoa para criar peças de uso cotidiano.'],
  ['Xícaras Ria', 'Oficina da Ria', 'Lisboa', 'Cerâmica', 28, '0% 0%', '#c7bbda', 'Par de chávenas de cerâmica com motivos azuis e brancos inspirados nos azulejos de Lisboa.', 'Pinto cada chávena à mão, inspirado nos azulejos das fachadas lisboetas.', 'PT'],
  ['Brincos Sol', 'Taller Sol de Barro', 'Guadalajara', 'Acessórios', 310, '33.333% 0%', '#dfaf88', 'Brincos de argila em tons terrosos, modelados à mão e inspirados no barro brunido de Tonalá.', 'Trabalho em Guadalajara. As cerâmicas da vizinha Tonalá inspiram minhas cores e texturas.', 'MX'],
  ["Pingente de filigrana Douro", "Fio do Douro", "Porto", "Acessórios", 46, "66.667% 0%", "#a9c8ae", "Pingente dourado com fios delicados e desenho inspirado na filigrana de Gondomar.", "Meu ateliê no Porto interpreta a filigrana da região em acessórios para o dia a dia.", "PT"],
  ["Guirlanda de papel picado", "Taller Papel al Viento", "Ciudad de México", "Decoração", 180, "100% 0%", "#e8a0a2", "Bandeirolas de papel de seda recortadas à mão para decorar festas e encontros.", "Faço papel picado em cores vivas, inspirado nas festas e mercados da Cidade do México.", "MX"],
  ["Caneca Mesa de Santa Fe", "High Desert Clay", "Santa Fe", "Cerâmica", 34, "0% 100%", "#7daea9", "Caneca de cerâmica com tons de adobe e um desenho que lembra as mesas do Novo México.", "Trabalho com barro e esmaltes inspirados na arquitetura de adobe e nas paisagens de Santa Fe.", "US"],
  ["Brincos Carnival de miçangas", "Crescent Bead Studio", "New Orleans", "Acessórios", 27, "33.333% 100%", "#c0a5d2", "Brincos feitos à mão com miçangas roxas, verdes e douradas, as cores do Mardi Gras.", "Faço acessórios em Nova Orleans, inspirados nas cores dos desfiles de Carnaval da cidade.", "US"],
  ["Luvas de lã Inverno do Québec", "Atelier Fil du Nord", "Québec", "Tricô", 48, "66.667% 100%", "#a1b9c8", "Par de luvas de lã tricotadas à mão, com listras em vermelho e creme.", "Faço peças de lã em pequenas séries para os dias frios da cidade de Québec.", "CA"],
  ["Bandeja de cedro Pacific", "Rain Coast Woodworks", "Vancouver", "Decoração", 54, "100% 100%", "#9bad86", "Bandeja rasa esculpida à mão em cedro reaproveitado, com bordas arredondadas.", "Trabalho com madeira reaproveitada em Vancouver, inspirado nas florestas e na costa da Colúmbia Britânica.", "CA"],
].map(([title, maker, city, category, price, position, color, description, story, country = 'BR'], index) =>
  ({id: String(index + 1), title, maker, city, country, category, price, position, color, description, story})
);

const englishSeed = {
  '1': ['Cabo Branco Tide Bowl', 'Hand-thrown bowl with a sea-green glaze inspired by the waters off Cabo Branco.', 'I work with clay and glazes inspired by the colors of the João Pessoa coast.'],
  '2': ['Ipanema Crochet Beach Tote', 'Yellow and turquoise cotton crochet beach tote with short handles.', 'I crochet cotton bags in small batches inspired by the colors of Rio’s beaches.'],
  '3': ['Fish Scale Flower Earrings', 'Floral earrings made with reclaimed fish scales, inspired by the jewelry made in Praia da Penha.', 'I make accessories with reclaimed materials, drawing inspiration from crafts on the Paraíba coast.'],
  '4': ['Copacabana Cup Set', 'Two ceramic cups hand-painted with the black-and-white waves of the Copacabana promenade.', 'I bring details from around Rio into small ceramic pieces for everyday use.'],
  '5': ['Arpoador Crochet Pouch', 'Small zippered cotton pouch with coral, peach, and lilac stripes inspired by the Arpoador sunset.', 'I crochet cotton bags in small batches inspired by the colors of Rio’s beaches.'],
  '6': ['Dune Sisal Basket', 'Shallow handwoven sisal basket that shows the natural color and texture of the fiber.', 'I work with natural fibers in João Pessoa to make everyday pieces.'],
  '7': ['Ria Cups', 'Pair of ceramic cups with blue-and-white patterns inspired by Lisbon azulejos.', 'I hand-paint each cup, taking inspiration from Lisbon’s tiled façades.'],
  '8': ['Sol Earrings', 'Hand-shaped clay earrings in earthy tones inspired by Tonalá burnished pottery.', 'I work in Guadalajara. The pottery of neighboring Tonalá inspires my colors and textures.'],
  '9': ["Douro Filigree Pendant", "Gold-toned pendant with delicate wirework inspired by Gondomar filigree.", "My Porto studio takes inspiration from the region’s filigree to make everyday jewelry."],
  '10': ["Papel Picado Garland", "Hand-cut tissue-paper flags for parties and gatherings.", "I make colorful papel picado inspired by the celebrations and markets of Mexico City."],
  '11': ["Santa Fe Mesa Mug", "Handmade ceramic mug in adobe tones with a design evoking the mesas of New Mexico.", "I work with clay and glazes inspired by Santa Fe’s adobe architecture and landscapes."],
  '12': ["Carnival Beaded Earrings", "Handmade earrings in purple, green, and gold, the colors of Mardi Gras.", "I make accessories in New Orleans inspired by the colors of the city’s Carnival parades."],
  '13': ["Québec Winter Wool Mittens", "Hand-knitted wool mittens with red and cream stripes.", "I knit wool pieces in small batches for cold days in Québec City."],
  '14': ["Pacific Cedar Tray", "Shallow tray hand-carved from reclaimed cedar, with rounded edges.", "I work with reclaimed wood in Vancouver, drawing inspiration from the forests and coast of British Columbia."],
};

const spanishSeed = {
  '1': ['Cuenco Marea de Cabo Branco', 'Cuenco torneado a mano con esmalte verde mar, inspirado en las aguas de Cabo Branco.', 'Trabajo con arcilla y esmaltes inspirados en la costa de João Pessoa.'],
  '2': ['Bolso de crochet Ipanema', 'Bolso de playa en crochet de algodón amarillo y turquesa, con asas cortas.', 'Hago bolsos de algodón en pequeñas series inspiradas en los colores de las playas de Río.'],
  '3': ['Pendientes Flor de Escama', 'Pendientes florales con escamas de pescado reutilizadas, inspirados en las biojoyas de Praia da Penha.', 'Hago accesorios con materiales reutilizados y me inspiro en la artesanía de la costa de Paraíba.'],
  '4': ['Juego de tazas Copacabana', 'Dos tazas de cerámica pintadas a mano con las ondas en blanco y negro del paseo de Copacabana.', 'Reinterpreto detalles de Río en pequeñas piezas de cerámica para el día a día.'],
  '5': ['Bolso pequeño Arpoador', 'Bolso pequeño de algodón con cremallera y rayas coral, melocotón y lila, inspirado en el atardecer de Arpoador.', 'Hago bolsos de algodón en pequeñas series inspiradas en los colores de las playas de Río.'],
  '6': ['Cesto de sisal Duna', 'Cesto bajo de sisal tejido a mano, con la textura y el color natural de la fibra.', 'Trabajo con fibras naturales en João Pessoa para crear piezas de uso diario.'],
  '7': ['Tazas Ria', 'Dos tazas con motivos azules y blancos inspirados en los azulejos de Lisboa.', 'Pinto a mano cada taza con inspiración en las fachadas de Lisboa.'],
  '8': ['Pendientes Sol', 'Pendientes de arcilla modelados a mano, en tonos inspirados en el barro bruñido de Tonalá.', 'Trabajo en Guadalajara. La cerámica de la vecina Tonalá inspira mis colores y texturas.'],
  '9': ["Colgante de filigrana Duero", "Colgante dorado de hilos delicados inspirado en la filigrana de Gondomar.", "En mi taller de Oporto, la filigrana de la región inspira accesorios para el día a día."],
  '10': ["Guirnalda de papel picado", "Banderines de papel de seda cortados a mano para fiestas y reuniones.", "Hago papel picado de colores vivos, inspirado en las fiestas y mercados de Ciudad de México."],
  '11': ["Taza Mesa de Santa Fe", "Taza de cerámica en tonos de adobe, con un diseño inspirado en las mesetas de Nuevo México.", "Trabajo con arcilla y esmaltes inspirados en la arquitectura de adobe y los paisajes de Santa Fe."],
  '12': ["Pendientes de cuentas Carnival", "Pendientes hechos a mano con cuentas moradas, verdes y doradas, los colores del Mardi Gras.", "Hago accesorios en Nueva Orleans inspirados en los colores de los desfiles de Carnaval de la ciudad."],
  '13': ["Manoplas de lana Invierno de Québec", "Manoplas de lana tejidas a mano, con rayas rojas y crema.", "Tejo piezas de lana en pequeñas series para los días fríos de la ciudad de Québec."],
  '14': ["Bandeja de cedro Pacífico", "Bandeja poco profunda tallada a mano en cedro recuperado, con bordes redondeados.", "Trabajo con madera recuperada en Vancouver, con inspiración en los bosques y la costa de Columbia Británica."],
};

export const categories = ['Todas', 'Cerâmica', 'Crochê', 'Tricô', 'Acessórios', 'Decoração'];
export const countries = {
  BR: {names: ['Brasil', 'Brazil', 'Brasil'], currency: 'BRL', cities: ['João Pessoa', 'Rio de Janeiro']},
  PT: {names: ['Portugal', 'Portugal', 'Portugal'], currency: 'EUR', cities: ['Lisboa', 'Porto']},
  MX: {names: ['México', 'Mexico', 'México'], currency: 'MXN', cities: ['Ciudad de México', 'Guadalajara']},
  US: {names: ['Estados Unidos', 'United States', 'Estados Unidos'], currency: 'USD', cities: ['Santa Fe', 'New Orleans']},
  CA: {names: ['Canadá', 'Canada', 'Canadá'], currency: 'CAD', cities: ['Québec', 'Vancouver']},
};
export const locales = ['pt-BR', 'en', 'es'];

// Fixed demo rates express how many units of each currency equal one US dollar.
const demoExchangeRates = {BRL: 5, USD: 1, EUR: 0.9, MXN: 18, CAD: 1.4};
export const displayCurrencies = ['local', ...Object.keys(demoExchangeRates)];

// Generic sample pictures for demo studios, so the studio photo can be previewed.
export const demoStudioPhotos = {'maker-BR-Trama Carioca': '/studios/trama-carioca.svg'};

export function studioKey(item) {
  return item.shopId ? 'shop-' + item.shopId : 'maker-' + item.country + '-' + item.maker;
}

export function itemCopy(item, locale) {
  const english = locale === 'en';
  const spanish = locale === 'es';
  const example = item.translations ? item.translations[locale] : (spanish ? spanishSeed : englishSeed)[item.id];
  if (example && !english && !spanish) return item;

  const defaultDescription = 'Peça artesanal.';
  const defaultStory = 'Ateliê participante do catálogo de demonstração.';
  const [title, description, story] = example ?? [
    item.title,
    item.description && item.description !== 'Peça artesanal disponível para retirada local.'
      ? item.description
      : spanish ? 'Pieza artesanal.' : english ? 'Handmade item.' : defaultDescription,
    item.story && item.story !== defaultStory
      ? item.story
      : spanish ? 'Taller participante en el catálogo de demostración.' : english ? 'Studio participating in the demo catalog.' : defaultStory,
  ];
  return {...item, title, description, story};
}

export function displayPrice(item, currency) {
  const original = countries[item.country].currency;
  if (currency === original) return item.price;
  const converted = item.price * demoExchangeRates[currency] / demoExchangeRates[original];
  return Number(converted.toFixed(2));
}

export function formatPrice(item, locale, currency) {
  const displayCurrency = currency === 'local' ? countries[item.country].currency : currency;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: displayCurrency,
    currencyDisplay: displayCurrency === 'MXN' || displayCurrency === 'CAD' ? 'code' : 'symbol',
  }).format(displayPrice(item, displayCurrency));
}
