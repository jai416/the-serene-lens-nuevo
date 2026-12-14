/**
 * Biblioteca de contenido por tema para las guías de The Serene Lens.
 *
 * M3.5.34 — Por qué existe: las 50 guías regeneradas en el PR #15 comparten las
 * MISMAS cinco secciones genéricas, así que el comprador paga por un texto que
 * no habla de su problema. Aquí cada tema tiene su propio cuerpo (mecanismo,
 * claves, rutina y señales de alarma) y cada guía lo combina con sus datos
 * concretos (título, descripción, precio, nivel) y con su contenido específico
 * (`guides.ts`).
 *
 * Sin I/O: este módulo es lógica pura y testeable.
 */

export interface TopicContent {
  titulo: string
  intro: string
  clave: string[]
  manana?: string[]
  noche?: string[]
  senales: string[]
  mitos: [string, string][]
}

export const TOPIC_CONTENT: Record<string, TopicContent> = {
  acne: {
    titulo: "Acné: mecanismos, tipos y tratamiento",
    intro:
      "El acné aparece cuando el folículo se obstruye con sebo y células muertas. En ese ambiente prolifera Cutibacterium acnes, que dispara la inflamación. Las hormonas, la genética, el estrés y algunos fármacos influyen, pero ninguno es la causa única: por eso los tratamientos que solo limpian no funcionan a largo plazo.",
    clave: [
      "Cada tipo de lesión marca un grado distinto: comedones (puntos negros y blancos), pápulas (rojas, sin pus), pústulas (con pus) y nódulos o quistes (profundos, dolorosos y con riesgo de cicatriz).",
      "El tratamiento ataca tres frentes a la vez: desobstruir el poro (ácido salicílico), reducir bacteria e inflamación (peróxido de benzoílo, ácido azelaico) y evitar la recaída (retinoides).",
      "Dos o tres activos bien elegidos funcionan mejor que diez productos: la irritación en sí misma perpetúa el acné.",
      "Si el acné es recurrente en pecho o espalda, las hormonas mandan más que los productos y conviene derivar a dermatología."
    ],
    manana: [
      "Limpieza suave (sin jabones agresivos) y protección solar SPF 50.",
      "Niacinamida o ácido azelaico al 10% para reducir la inflamación residual."
    ],
    noche: [
      "Limpieza, retinoid (adapaleno 0,1% o retinol 0,3%) dos noches por semana y humectante no comedogénico.",
      "En noches de retinoid, espera 20 minutos antes de hidratar para reducir la irritación."
    ],
    senales: [
      "Nódulos, quistes o cicatrices que aparecen: dermatología, no rutina.",
      "Sin mejoría tras 8 a 12 semanas de uso consistente.",
      "Acné de aparición súbita en la edad adulta: puede ser hormonal."
    ],
    mitos: [
      ["El acné es por falta de limpieza", "Limpiar en exceso irrita la piel y puede empeorar la inflamación."],
      ["El sol cura el acné", "Reduce la inflamación un rato y a largo plazo deja manchas y textura."]
    ]
  },
  manchas: {
    titulo: "Manchas: por qué aparecen y cómo se atenúan",
    intro:
      "Una mancha es melanina acumulada en una capa concreta de la piel. Puede venir de una lesión inflamada (post-acné), del sol, de cambios hormonales o de irritación repetida. Ninguna mancha se va sola: si no se trata la causa, la melanina vuelve a acumularse.",
    clave: [
      "Hay dos tipos que se comportan de forma distinta: las manchas post-inflamatorias (superficiales, se van en semanas) y el melasma o la hiperpigmentación melanosomal (profundas, requieren años de tratamiento).",
      "Para las superficiales, los activos con mejor evidencia son la vitamina C (10-20%) y el ácido tranexámico (2-5%); para las profundas, los retinoides.",
      "El SPF 50 a diario es la mitad del tratamiento: sin él, cualquier activo se deshace en semanas.",
      "Tratar y prevenir van juntos: si quitas la mancha pero no la causa, vuelve en 4 a 8 semanas."
    ],
    manana: ["Vitamina C o ácido tranexámico, y SPF 50 como último paso de la rutina."],
    noche: ["Retinoid (aumenta la renovación y dispersa la melanina) más niacinamida al 5%."],
    senales: [
      "Manchas nuevas que aparecen o cambian de forma: revisión dermatológica.",
      "Manchas en zonas que nunca se exponen al sol (palmas, mucosas): consulta."
    ],
    mitos: [
      [
        "El limón quita las manchas",
        "El ácido cítrico irrita y, con el sol, puede causar hiperpigmentación de rebote."
      ],
      [
        "Las manchas son solo genéticas",
        "El sol, los cambios hormonales y la inflamación son factores igual de reales."
      ]
    ]
  },
  melasma: {
    titulo: "Melasma: la mancha que vuelve",
    intro:
      "El melasma no es una mancha cualquiera: es un aumento de melanina estimulado por las hormonas y por la luz, y por eso tiende a volver aunque mejore. Es una de las razones más comunes de consulta al dermatólogo.",
    clave: [
      "Tres factores marcan el riesgo: exposición solar, hormonas (embarazo, anticonceptivos, disfunción tiroidea) y vascularización de la piel.",
      "Los AHA y la hidroquinona (con supervisión médica) aceleran, pero el factor solar y hormonal sigue siendo la fuente: sin controlar ambos, la recidiva es la norma.",
      "La protección física (sombrero, gafas, sombra) y el SPF 50 con óxido de hierro son tan importantes como los activos.",
      "Un protocolo de 12 meses es realista; esperar resultados en semanas es la razón número uno de abandono."
    ],
    manana: ["SPF 50 y protector físico (sombrero y sombra), más vitamina C o ácido tranexámico."],
    noche: ["AHA del 8 al 10% o retinoid, en noches alternas, más niacinamida."],
    senales: [
      "Cualquier hiperpigmentación asimétrica, con bordes irregulares: valor dermatológico.",
      "Recaída rápida tras cada tratamiento: hay que buscar el factor hormonal."
    ],
    mitos: [
      ["El melasma es suciedad", "No tiene nada que ver con la higiene: es un exceso de producción de melanina."],
      [
        'Mito: "con protector solar el melasma se va solo".',
        "Verdad: el SPF frena el avance, pero un melasma ya establecido necesita tratamiento, tiempo y constancia."
      ]
    ]
  },
  pielgrasa: {
    titulo: "Piel grasa: control, no castigo",
    intro:
      "La piel grasa produce más sebo, y el sebo es en sí mismo un emoliente. El error más común es deshidratar la piel para controlar el brillo, lo que dispara una respuesta de rebote y más sebo.",
    clave: [
      "El brillo se gestiona con niacinamida, ácido salicílico y ácido polihidroxilado, no con alcohol.",
      "Hidratar es lo que regula la producción: una piel deshidratada produce más sebo.",
      "Los comedones son lo normal, no una enfermedad: lo que se trata es la obstrucción, no el sebo.",
      "Niacinamida al 5-10% y zinc PCA son la combinación con mejor tolerancia y menos complicaciones."
    ],
    manana: ["Gel de limpieza (salicílico del 0,5 al 2%), niacinamida o ácido polihidroxilado y SPF 50 en gel."],
    noche: ["Retinoid del 0,3 al 0,5% o ácido salicílico, en noches alternas, con textura ligera."],
    senales: [
      "Brotes inflamatorios persistentes o aparición repentina: consulta.",
      "Si el brillo viene acompañado de puntos inflamados dolorosos, puede haber acné y conviene tratarlo por separado."
    ],
    mitos: [
      ["Hay que usar jabones fuertes", "Destruyen la barrera y aumentan el brillo a medio plazo."],
      [
        'Mito: "lavar a diario y con agua caliente quita el brillo".',
        "Verdad: al quitar el sebo de más la piel seca y vuelve a producir aún más."
      ]
    ]
  },
  textura: {
    titulo: "Poros y textura: qué se puede cambiar de verdad",
    intro:
      "Los poros no se cierran: son aperturas del folículo cuyo tamaño depende del sebo, la genética y la elastina de la piel. Lo que sí se puede mejorar es la rugosidad de la superficie y la visibilidad de los poros.",
    clave: [
      "El único activo con evidencia sólida para la textura es el retinoid, que acelera la renovación celular.",
      "Los AHA alisan la superficie y el ácido salicílico trabaja dentro del poro.",
      "La iluminación y el acabado del producto influyen más en lo que se percibe que la crema.",
      "El protector solar y los retinoides son la base para no perder elastina, que es lo que ensancha los poros."
    ],
    manana: ["Niacinamida y SPF 50: la textura se ve más lisa en semanas."],
    noche: ["AHA del 8% una o dos noches por semana y retinoid en noches alternas."],
    senales: [
      "Textura irregular de aparición súbita o con otros síntomas: consulta.",
      "Si la textura llega con picor, ardor o descamación, el problema es la barrera, no la textura."
    ],
    mitos: [
      [
        "Los cepillos para poros los reducen",
        "Un exfoliante físico no cambia el tamaño del folículo, solo la superficie."
      ],
      [
        'Mito: "la textura irregular se arregla exfoliando más".',
        "Verdad: exfoliar de más la daña; se corrige con activos que renuevan, hidratación y tiempo."
      ]
    ]
  },
  hidratacion: {
    titulo: "Hidratación: agua, lípidos y ceramidas",
    intro:
      "Hidratar no es poner agua: es mantener el agua dentro de la piel y la barrera que la retiene. El estrato córneo necesita agua y lípidos, así que una crema con solo agua no hidrata.",
    clave: [
      "Regla de los 3: humectante (agua, como ácido hialurónico o glicerina), emoliente (aceites, escualano) y oclusivo (ceramidas).",
      "El ácido hialurónico retiene hasta 1000 veces su peso en agua, pero necesita una capa oclusiva encima para que no se evapore.",
      "Si la piel tira después de limpiarla, la barrera está dañada, no mal hidratada.",
      "En climas tropicales, la gel-crema y las texturas ligeras funcionan mejor que las cremas ricas."
    ],
    manana: ["Hidratante ligero y SPF 50."],
    noche: ["Crema con ceramidas más dos o tres gotas de aceite o sérum de escualano."],
    senales: [
      "Tirones, descamación o enrojecimiento persistente: dermatología.",
      "Si la piel amanece hinchada y opaca, puede ser retención de líquidos: cambia la humidificación antes de añadir activos."
    ],
    mitos: [
      ["Beber agua hidrata la piel", "Ayuda al organismo, pero la piel se hidrata de fuera hacia dentro."],
      [
        'Mito: "beber mucha agua hidrata la piel".',
        "Verdad: la piel se hidrata con lo que le aplicas y con la humedad del ambiente, no con el agua que bebes."
      ]
    ]
  },
  barrera: {
    titulo: "Barrera cutánea: diagnóstico y reparación",
    intro:
      "La barrera cutánea es un muro de ceramidas, ácidos grasos y colesterol. Cuando se rompe (exceso de activos, clima, sobrelimpieza) aparece la piel reactiva: ardor, tirones y enrojecimiento.",
    clave: [
      "Los signos de barrera dañada son sequedad, eritema reactivo, tirones y sensibilidad a productos que antes tolerabas.",
      "La reparación tarda 4 a 8 semanas y depende de reducir estímulos: dos o tres productos, sin exfoliantes y sin fragancia.",
      "Ceramidas, colesterol y ácidos grasos en proporción aproximada 3:1:1 son los lípidos con mejor respaldo.",
      "El clima es un factor igual de infravalorado: aire seco, aire acondicionado y agua caliente empeoran todo."
    ],
    manana: ["Limpiador sin sulfatos, ceramidas y SPF mineral."],
    noche: ["Ceramidas y escualano o manteca; nada exfoliante hasta que la piel deje de arder."],
    senales: ["Dolor o ardor persistente tras productos básicos.", "Eccema con grietas o sangrado."],
    mitos: [
      ["Hay que exfoliar para renovar la piel", "Con la barrera dañada, exfoliar empeora el daño."],
      [
        'Mito: "si arde, es que el activo está trabajando".',
        "Verdad: arder es señal de daño; la constancia se gana con menos activos y más tiempo."
      ]
    ]
  },
  solar: {
    titulo: "Protección solar: elegir bien y usar todos los días",
    intro:
      "El SPF indica la protección frente a la quemadura solar, no frente al daño fotoquímico (manchas y fotoenvejecimiento). Para la piel lo importante es el espectro UVA y UVB, la cantidad aplicada y la reaplicación.",
    clave: [
      "SPF 30 ya no basta en latitudes altas o con piel clara: usa SPF 50 o más en rostro, cuello y manos.",
      "Un protector solar nuevo debe tener fotoprotección celular: óxido de hierro, extractos y filtros físicos.",
      "La cantidad importa: casi todos aplican la cuarta parte de lo necesario (la regla de los dos dedos para rostro y cuello).",
      "Reaplica cada 2 horas y siempre después de sudar, bañarte o estar en la playa."
    ],
    manana: ["SPF 50 o más como último paso, con dos dedos de producto, reaplicando cada 2 horas."],
    noche: ["La luz visible de ventanas y pantallas también genera manchas: un serum de vitamina C ayuda."],
    senales: [
      "Quemaduras recurrentes: tu SPF es insuficiente o la cantidad es baja.",
      "Manchas en zonas sin exposición solar: consulta."
    ],
    mitos: [
      ["En la nube no hace falta", "Hasta el 80% de la UVA atraviesa las nubes."],
      [
        'Mito: "en días nublados no hace falta SPF".',
        "Verdad: hasta el 80 por ciento de los rayos UVA atraviesan las nubes, así que el daño se acumula todo el año."
      ]
    ]
  },
  antiedad: {
    titulo: "Anti-edad: qué funciona de verdad",
    intro:
      "El envejecimiento de la piel es, en buena parte, daño solar acumulado. Por eso el orden de prioridad es SPF, después retinoid y después el resto. Ningún serum de lujo sustituye esa base.",
    clave: [
      "El retinoid es el activo con mejor evidencia para líneas finas, textura y manchas.",
      "La vitamina C es el mejor protector antioxidant diurno y ayuda a estabilizar las fórmulas.",
      "La noche es para la reparación: retinoid, péptidos y ceramidas.",
      "Expectativas realistas: 8 a 12 semanas para textura y brillo, 6 meses para líneas."
    ],
    manana: ["Vitamina C del 10 al 20% y SPF 50."],
    noche: ["Retinol del 0,3 al 0,5% o retinaldehído al 0,05%, dos noches por semana, más ceramidas."],
    senales: [
      "Cambios en la piel o manchas nuevas: dermatología.",
      "Si la piel cambia de textura de golpe o aparece un lunar nuevo o cambiante, no lo trates como envejecimiento: revísalo."
    ],
    mitos: [
      [
        "El ácido hialurónico rellena las líneas",
        "Hidrata y da volumen inmediato, pero no cambia la estructura del colágeno."
      ],
      [
        'Mito: "las líneas se quitan con una crema".',
        "Verdad: las líneas de expresión responden a retinoides y protección solar; las estáticas necesitan procedimientos."
      ]
    ]
  },
  ojeras: {
    titulo: "Ojeras: color, vascular y bolsas",
    intro:
      "La ojera tiene tres causas que se confunden entre sí: color (genético y por hiperpigmentación), vascular (ojeras azules o rojizas) y bolsas (retención de líquidos). Cada una responde a un tratamiento distinto.",
    clave: [
      "Las ojeras pigmentadas (marrón o gris) responden a vitamina C, retinoid y SPF; las vasculares (azul o violeta) al sueño, el frío y la cafeína.",
      "El retinoid oscurece la zona: cualquier producto irritante (retinol, AHA) las hace más evidentes.",
      "Las bolsas de la mañana se deben a la posición: dormir con la cabeza elevada reduce la retención.",
      "La hidratante del contorno es obligatoria: es la primera zona que muestra la deshidratación."
    ],
    manana: ["Vitamina C o PPA (cafeína) y SPF 50 en el contorno."],
    noche: ["Retinol del 0,1 al 0,3% en noches alternas, empezando despacio, más gel de cafeína."],
    senales: [
      "Ojera de aparición súbita y solo en un ojo: consulta.",
      "Si un ojo está hinchado, duele o cambia de color de forma asimétrica, no es una ojera: pide atención."
    ],
    mitos: [
      ["El frío con cuchara quita las ojeras", "El efecto es momentáneo y puede irritar."],
      [
        'Mito: "las ojeras son solo falta de sueño".',
        "Verdad: también influyen la circulación, la predisposición genética y el exceso de sombra por melanina."
      ]
    ]
  },
  ingredientes: {
    titulo: "Ingredientes activos: qué hace cada uno",
    intro:
      "Un activo es un ingrediente con mecanismo y evidencia. Conocerlos evita comprar por marketing y permite combinarlos bien.",
    clave: [
      "Retinoides: rotación celular, líneas, manchas y acné. El más eficaz y el más irritante: se introduce despacio.",
      "Vitamina C: antioxidante y despigmentante; se oxida con el aire, la luz y el calor.",
      "Niacinamida: regula el sebo, calma, mejora la barrera y unifica el tono. Compatible con casi todo.",
      "Ácidos exfoliantes: los AHA renuevan la superficie, el BHA entra al poro y el PHA es el más suave.",
      "Ceramidas y escualano: reparan y retienen; son la base de la barrera."
    ],
    manana: ["Vitamina C, niacinamida y SPF."],
    noche: ["Un activo exfoliante o retinoid, en noches alternas."],
    senales: [
      "Irritación persistente tras 2 semanas: baja la frecuencia.",
      "Si un activo te irrita o provoca ronchas, deja de usarlo y anota el producto: esa información vale más que cualquier reseña."
    ],
    mitos: [
      [
        "Todos los activos se pueden combinar",
        "Mezclar retinoides y exfoliantes la misma noche es la causa más común de piel irritada."
      ],
      [
        'Mito: "si la lista INCI es corta, el producto es natural".',
        "Verdad: la lista se ordena por concentración, no por origen, y un extracto no dice nada por sí solo."
      ]
    ]
  },
  limpieza: {
    titulo: "Limpieza: el paso que más daño hace",
    intro:
      "Limpiar es retirar sebo, sudor y restos de producto, no esterilizar la piel. El error más común es el exceso: la piel responde con más sebo y con inflamación.",
    clave: [
      "Por la noche, aceite o leche limpiadora y después gel. Por la mañana, solo agua o limpiador suave si hay sebo.",
      "El pH de la piel es 4,5-5,5: los jabones alcalinos lo alteran y dejan la piel tirante.",
      "Agua caliente y agua con cal resecan la barrera. Agua templada, siempre.",
      "El doble cleanse solo hace falta con maquillaje o protector solar muy resistente."
    ],
    manana: ["Agua o limpiador suave si hay sebo."],
    noche: ["Doble limpieza si hay SPF resistente o maquillaje; si no, un solo limpiador."],
    senales: [
      "Tirones inmediatamente después de lavar: el limpiador es demasiado fuerte.",
      "Si después de limpiar sigues con tirones y rojez, el problema no es la suciedad: es la sequedad."
    ],
    mitos: [
      ["Hay que lavarse tres veces al día", "Más lavados significan más sebo y más inflamación."],
      [
        'Mito: "lavar más quita más".',
        "Verdad: los limpiadores excesivos dañan la barrera y el sebo vuelve más rápido."
      ]
    ]
  },
  tipopiel: {
    titulo: "Tipo de piel: cómo identificarla de verdad",
    intro:
      "El tipo de piel se define por dos variables medibles: cuánto sebo produce la piel y cómo reacciona a los productos. La sensibilidad es una condición aparte, no un tipo.",
    clave: [
      "La prueba del papel: si a media hora de lavarte la piel brilla, es grasa o mixta; si tira o pica, es seca o sensible.",
      "La secuencia de la mañana distingue la seborrea de la deshidratación: si brilla pero se siente tirante, es mixta deshidratada.",
      "El tipo de piel cambia con la adolescencia, el clima, el embarazo o la medicación. Revísalo cada temporada.",
      "El análisis con IA da un punto de partida objetivo: úsalo para confirmar tu intuición, no para sustituirla."
    ],
    manana: ["Texturas ligeras si hay brillo; crema si hay tirones."],
    noche: ["Texturas ligeras si hay brillo; crema si hay tirones."],
    senales: [
      "Cambios bruscos de tipo de piel sin causa clara.",
      "Si la piel cambia de forma brusca en pocas semanas, con descamación o picor intenso, puede ser una dermatitis o una reacción a productos."
    ],
    mitos: [
      ["Las mixed skin tienen zonas fijas", "El patrón de brillo cambia con el clima, la hora y la dieta."],
      [
        'Mito: "el tipo de piel es fijo para siempre".',
        "Verdad: cambia con el clima, la edad, la medicación y el estrés; conviene reevaluarlo cada temporada."
      ]
    ]
  },
  principiantes: {
    titulo: "Empezar bien es empezar poco",
    intro:
      "La rutina de skincare no es un catálogo: es una secuencia. Limpiar, hidratar, tratar y proteger. Si algo no cabe en ese marco, probablemente no hace falta.",
    clave: [
      "Regla de los 3 pasos para empezar: limpiador, humectante y SPF. Añade activos uno a uno, con 2 a 4 semanas de margen.",
      "Orden de aplicación: de más ligero a más denso (agua, serum, crema, aceite, SPF).",
      "La constancia gana a la potencia: un producto usado 90 días al día supera a tres productos usados una semana.",
      "Fotografía tu piel cada 2 semanas con la misma luz: es la única forma objetiva de ver el progreso."
    ],
    manana: ["Limpieza, humectante y SPF."],
    noche: ["Limpieza y humectante, más un activo cuando toque."],
    senales: [
      "Tras 8 semanas de rutina correcta sin mejora: dermatología.",
      "Si tras cuatro semanas no notas diferencia y tu piel está bien, el problema no suele ser el producto: es la constancia o el objetivo."
    ],
    mitos: [
      ["Hay que tener diez pasos", "La sobreestimulación es la primera causa de piel reactiva."],
      [
        'Mito: "empezar con muchos activos acelera los resultados".',
        "Verdad: la piel tolera un cambio cada dos o tres semanas, y empezar de más es la primera causa de abandono."
      ]
    ]
  },
  clima: {
    titulo: "Cuidado de la piel en clima tropical",
    intro:
      "En climas cálidos y húmedos el reto no es la sequedad: es el sebo, el sudor y la oclusión. Las texturas richas se vuelven pesadas y la piel brilla más de lo que debería.",
    clave: [
      "Gel-crema o gel en lugar de crema: la oclusión extra retiene sudor y sebum.",
      "Limpieza doble si usas protector solar resistente; si no, un solo gel.",
      "SPF 50 en textura gel, resistente al sudor, y reaplicado cada 2 horas.",
      "El aire acondicionado dentro de casa reseca: una hidratante ligero dentro y uno más rico al final del día."
    ],
    manana: ["Gel de limpieza, gel-crema y SPF 50 en gel."],
    noche: ["Limpieza, niacinamida y retinoid en noches alternas."],
    senales: [
      "Brotes en la frente y la zona T persistentes.",
      "Si en el calor aparecen granitos o irritación en cuello y pecho, puede ser foliculitis y no un problema de rutina."
    ],
    mitos: [
      ["En el trópico no hace falta SPF 50", "La luz es más intensa y la UVA es anual, no estacional."],
      [
        'Mito: "en clima húmedo no hace falta crema".',
        "Verdad: la humedad del ambiente no repone agua en la piel; hidratar y proteger siguen haciendo falta."
      ]
    ]
  },
  Multiple: {
    titulo: "Múltiples activos sin irritar",
    intro:
      "Combinar activos es una de las cosas que más daño hace cuando no se hace con criterio. La piel tolera mejor los activos separados en el tiempo.",
    clave: [
      "Regla de las dos capas: no más de dos activos nuevos a la vez, con 2 a 4 semanas entre uno y otro.",
      "No combines retinoid, AHA y BHA en la misma rutina: alterna noches.",
      "El orden importa y siempre hay SPF al día siguiente si usaste retinoid o exfoliante.",
      "Señales de sobreexposición: ardor, tirones o enrojecimiento que no se calma en 30 minutos."
    ],
    manana: ["Vitamina C, niacinamida y SPF."],
    noche: ["Alterna: una noche retinoid, una noche exfoliante y una noche de descanso."],
    senales: [
      "Inflamación que dura más de una hora tras aplicar.",
      "Si no sabes qué producto te provocó la reacción, vuelve al mínimo y reincorpora los activos de uno en uno."
    ],
    mitos: [
      ["Todos a la vez es más rápido", "El resultado es piel inflamada, no piel mejor."],
      [
        'Mito: "combinar activos acelera el resultado".',
        "Verdad: sin estrategia suelen irritar; lo que funciona es una rotación ordenada."
      ]
    ]
  },
  resultados: {
    titulo: "Rutinas y resultados: qué esperar",
    intro:
      "Saber qué esperar evita los dos errores más comunes: abandonar antes de tiempo y escalar la rutina cuando la piel necesita calma.",
    clave: [
      "Semana 1 a 2: adaptación (puede haber tirones leves).",
      "Semana 3 a 4: calma de la piel reactiva.",
      "Semana 5 a 8: primera mejoría visible en textura y uniformity.",
      "Mes 3 a 6: resultados reales en líneas y manchas."
    ],
    manana: ["SPF 50 todos los días, sin excepción."],
    noche: ["Un activo a la vez, con 4 semanas de evaluación."],
    senales: [
      "Si tras 8 semanas no hay cambio, el problema suele ser la técnica o la constancia.",
      "Si tras doce semanas de uso constante no hay cambio medible en fotos comparables, revisa el diagnóstico con un profesional."
    ],
    mitos: [
      ["Si no lo noto en una semana, no funciona", "La piel necesita ciclos de 28 días."],
      [
        'Mito: "en dos semanas se ve el resultado".',
        "Verdad: la dermis se renueva en ciclos de semanas; los cambios reales se miden entre la octava y la duodécima semana."
      ]
    ]
  },
  profesional: {
    titulo: "Cosas que requieren un profesional",
    intro: "Separar lo que puede hacer un cosmético de lo que necesita un médico evita pérdidas de tiempo y dinero.",
    clave: [
      "Cosmético: hidrata, exfolia, despigmenta y protege.",
      "Médico: inflamación, cicatrices, melasma severo, nódulos y quistes.",
      "El dermatólogo puede recetar retinoides, hidroquinona o tratamientos sistémicos: no los sustituyas por cosméticos.",
      "Un buen profesional te dará una rutina que puedas sostener, no doce productos."
    ],
    manana: ["SPF 50 y la rutina básica que puedas mantener."],
    noche: ["Lo que te indique el profesional, introducido poco a poco."],
    senales: [
      "Todo lo que no mejora con tres meses de rutina.",
      "Lesiones dolorosas, sangrantes o que cambian de forma.",
      "Ante efectos adversos, piel inflamada o síntomas generales, hay que derivar a dermatología y no continuar el protocolo."
    ],
    mitos: [
      ["Más productos da más resultado", "La adherencia a una rutina simple gana siempre."],
      [
        'Mito: "un protocolo se puede copiar a otro paciente".',
        "Verdad: lo que funciona depende del diagnóstico, del tipo de piel y de la historia clínica."
      ]
    ]
  },
  rutinas: {
    titulo: "Rutinas que se sostienen",
    intro:
      "Una rutina no es una lista de productos: es un orden. Cada paso cumple una función y una frecuencia, y quitar un paso es tan válido como añadir uno. La rutina que funciona es la que puedes repetir durante meses, no la más completa del primer día.",
    clave: [
      "El orden importa: limpieza, activo, hidratación y protección solar no son intercambiables.",
      "Menos es más: una rutina de tres pasos bien ejecutados supera a una de diez productos a la vez.",
      "La frecuencia también es parte de la rutina: un exfoliante o un retinoides no se usa a diario.",
      "El producto más caro no es el más eficaz: la constancia y la dosis importan más que la marca."
    ],
    manana: [
      "Limpia con agua o con un limpiador suave.",
      "Aplica el activo principal sobre piel ligeramente húmeda.",
      "Sella con una crema y termina siempre con protector solar."
    ],
    noche: [
      "Limpia con un limpiador que elimine el protector solar y el sudor del día.",
      "Alterna el activo con noches de descanso si tu piel es reactiva.",
      "Hidrata con una crema con ceramidas o escualano."
    ],
    senales: [
      "Si tras dos meses la rutina no mejora nada, el problema suele ser el diagnóstico o el objetivo, no los productos.",
      "Con piel sensible o reactiva, simplifica y observa: quitar productos suele funcionar mejor que añadirlos."
    ],
    mitos: [
      [
        'Mito: "más pasos es una rutina mejor".',
        "Verdad: cada paso extra es una oportunidad más de irritarse y de equivocarse."
      ],
      [
        'Mito: "si un producto no da resultado en una semana, no sirve".',
        "Verdad: la dermis tarda ciclos enteros en responder."
      ]
    ]
  }
}
