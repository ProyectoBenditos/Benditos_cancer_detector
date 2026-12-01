# OncoScan: recorrido para la reunión con la patóloga

**Fecha:** 1 de diciembre de 2026
**Presentan:** Mateo Salas y Luis De Ávila
**Duración sugerida:** 25 minutos de recorrido y 20 de conversación

> OncoScan es una plataforma académica de apoyo. No es un dispositivo médico certificado ni tiene registro INVIMA. Esto se dice al principio y no se esconde: da más credibilidad, no menos.

---

## Parte 0. Antes de entrar (solo para nosotros)

El profesor Sanclemente pidió confirmar cada ítem. Esto es lo que se verificó hoy, 1 de diciembre de 2026.

| Ítem del profesor | Estado | Evidencia | Qué falta |
|---|---|---|---|
| ¿Está listo OncoScan? | **Sí, para una demostración académica** | La web responde (código 200), el servidor de datos responde y el servidor de IA responde `modelo_listo: true`, versión `multimodal-v1.2` | Nada para la demo |
| ¿Funcionan todos los módulos? | **Sí en pruebas automáticas** | 137 pruebas del servidor y 457 de la web, todas pasan. Se hizo una predicción real contra el servidor de IA y devolvió resultado y mapa de calor | Hacer un recorrido manual de 10 minutos con la cuenta de demo antes de la reunión. No se hizo clic en cada pantalla |
| ¿Presentación de principio a fin? | **Lista en este documento** | Parte 2 (recorrido) | Tener un caso de prueba cargado de antemano por si la red falla |
| Protocolos y estándares médicos | **Sí, implementados** | Ver la tabla de la Parte 3 | — |
| Indicadores de precisión, validación y entrenamiento | **Sí, con matices** | Ver la Parte 4 | Las cifras buenas son del modelo v2, que aún no está publicado en la plataforma |
| Video con storytelling | **No verificado** | No está en el repositorio | Confirmar el enlace y que se reproduzca sin internet |

### Tres cosas que hay que saber antes de hablar de cifras

1. **La plataforma hoy responde con el modelo v1.2.** Las cifras que se muestran en la página "Detalles del sistema" (sensibilidad 95 %, AUC 0,97) son del modelo v2, que se probó en el laboratorio pero aún no se publica. La propia página lo avisa. Si preguntan, se dice así.
2. **El modelo v1.2 pide como dato de entrada la impresión de malignidad del médico.** Se confirmó hoy: el servidor rechaza la petición si falta ese campo. Por eso no presentamos la cifra de 0,950 de v1.2 como rendimiento propio de la IA.
3. **El clasificador de subtipos histológicos (CLID, 99,39 %) no se debe presentar como logro ante una patóloga.** Distinguir adenocarcinoma de escamoso solo con la tomografía es algo que ella sabe que requiere el microscopio. Si sale el tema, se presenta como exploratorio y se le pide su opinión (pregunta 9 de la Parte 5).

### Respuesta corta para el profesor

> Profesor, confirmamos ítem por ítem: la plataforma está desplegada y responde (web, servidor y motor de IA verificados hoy); las 594 pruebas automáticas pasan; los estándares implementados son DICOM PS3.15 para anonimización, Ley 1581 para datos sensibles, Lung-RADS v2022 asignado por el especialista y las guías GPC 36, ACCP y Fleischner como referencia. Los indicadores de entrenamiento y validación están en la página del modelo, con la aclaración de que el modelo v2 aún no está en producción. El video [confirmar enlace]. Hoy lo presentamos a la patóloga interesada.

---

## Parte 1. La idea en una frase

> **OncoScan ayuda a que un nódulo pulmonar sospechoso no se quede esperando: ordena el caso, lo explica con imágenes y deja al especialista la última palabra.**

Si solo queda tiempo para una frase, es esa.

---

## Parte 2. El recorrido (guion)

### Acto 1. El problema (3 minutos)

**Qué decir:**

> "El cáncer de pulmón es el cáncer más diagnosticado del mundo y el que más muertes causa: cerca de 2,5 millones de casos nuevos y 1,8 millones de muertes en 2022."

> "La diferencia entre encontrarlo temprano o tarde es enorme. Cuando se detecta localizado, alrededor de 6 de cada 10 pacientes siguen vivos a los cinco años. Cuando ya hay metástasis, menos de 1 de cada 10. Y casi la mitad de los casos se encuentra tarde."

> "Sabemos que la tomografía de baja dosis salva vidas: en el estudio NLST redujo la mortalidad por cáncer de pulmón un 20 %, y en el estudio NELSON un 24 % en hombres."

> "Pero la tomografía encuentra muchos nódulos, y la mayoría son benignos. El reto no es solo encontrarlos: es decidir cuáles merecen ir a biopsia y cuáles no. Ahí está el cuello de botella, y ahí termina en su laboratorio."

**Fuentes:**
- Bray F. et al. *Global cancer statistics 2022: GLOBOCAN*. CA Cancer J Clin. 2024. https://doi.org/10.3322/caac.21834
- SEER, *Cancer Stat Facts: Lung and Bronchus Cancer*. https://seer.cancer.gov/statfacts/html/lungb.html
- National Lung Screening Trial Research Team. *Reduced lung-cancer mortality with low-dose CT screening*. NEJM. 2011. https://doi.org/10.1056/NEJMoa1102873
- de Koning H.J. et al. *Reduced lung-cancer mortality with volume CT screening (NELSON)*. NEJM. 2020. https://doi.org/10.1056/NEJMoa1911793

### Acto 2. La historia de un nódulo (4 minutos)

Contarlo como historia, no como lista de funciones. **El caso es ficticio** y se dice.

> "Imagínese a una paciente de 62 años, exfumadora, con una tomografía de control. Aparece un nódulo de 9 milímetros en el lóbulo superior derecho."

> "Antes de ver lo que opina la IA, el radiólogo registra su propia impresión. Lo llamamos **lectura ciega**, y existe para que la máquina no lo influya."

> "Después la IA da su valoración y muestra **dónde miró**, con un mapa de calor sobre la imagen. No es una caja negra que dice 'cáncer sí o no'."

> "El radiólogo mide el nódulo en milímetros, marca lo que le llama la atención, asigna la **categoría Lung-RADS** y decide la conducta: control a 3 meses, PET o biopsia. **La categoría la pone siempre el médico, nunca la IA.**"

> "Sale un informe estandarizado. Si la conducta es biopsia, la muestra llega a usted."

**La pausa clave:**

> "Y aquí se rompe la historia. El resultado de su laboratorio, que es la verdad sobre ese nódulo, nunca vuelve al sistema. La IA nunca se entera de si acertó. **Eso es lo que venimos a proponerle cambiar.**"

### Acto 3. Demostración en vivo (6 minutos)

Hay que tenerla ya abierta y con la sesión iniciada. Si la red falla, usar las capturas de `docs/qa/screenshots-defensa/`.

| Paso | Qué mostrar | Pantalla | Qué decir |
|---|---|---|---|
| 1 | Registro y aprobación de médicos | `/signup` y `/cuenta-pendiente` | "Solo entran médicos aprobados por un administrador." |
| 2 | Subir un estudio | `/platform/upload` | "Al subirlo, el sistema borra nombre, documento e institución del archivo antes de guardarlo." |
| 3 | Lectura ciega | Detalle del estudio | "Primero la opinión del médico, luego la de la máquina." |
| 4 | Resultado y mapa de calor | Visor | "Aquí miró el modelo. Puedo acercarme, ajustar brillo, medir en milímetros y dejar notas." |
| 5 | Valoración del especialista | Formulario bajo el visor | "Concuerda o discrepa, Lung-RADS, conducta. Todo queda guardado." |
| 6 | Informe | `/platform/uploads/[id]/informe` | "Informe imprimible, con la sección de patología que nos interesa que usted revise." |
| 7 | Modo práctica | `/platform/practica` | "Sirve para formar residentes con casos ya resueltos." |
| 8 | Pulmón en 3D (opcional) | `/demo/pulmon-3d` | "Reconstrucción tridimensional del estudio: es lo que viene." |

### Acto 4. Cómo cuidamos al paciente (3 minutos)

> "Para nosotros, la seguridad no es un adorno: está en el diseño."

Ver la tabla de la Parte 3. Destacar solo tres cosas:
1. **Los datos salen anónimos desde el primer momento** (estándar internacional DICOM).
2. **El médico siempre decide**: la IA no asigna Lung-RADS ni conducta.
3. **La lectura ciega** evita que el médico se deje llevar por la máquina.

### Acto 5. Qué tan bien funciona (4 minutos)

Ser honestos aquí es lo que más vende ante una científica.

> "Entrenamos con LIDC-IDRI, una base pública de 1.018 tomografías anotadas por cuatro radiólogos."

> "Probamos la versión más reciente con 56 pacientes que el sistema nunca había visto. De 203 imágenes que tenían un nódulo, encontró 193, es decir el 95 %. De 154 sin nódulo, acertó en 132, el 86 %."

> "Pero queremos ser claros con usted: eso mide si **encuentra** el nódulo, no si **es cáncer**. Y la base con la que entrenamos dice lo que **opinaron** cuatro radiólogos, no lo que dijo la patología. En esa base, muchas veces los cuatro ni siquiera coincidieron."

> "En un estudio internacional publicado este año (LUNA25), la mejor IA superó a 65 radiólogos estimando el riesgo de malignidad (AUC de 0,78 frente a 0,70). Pero otro estudio mostró que, en hospitales distintos, medir solo el tamaño del nódulo funciona casi igual que muchos modelos. **La pregunta abierta en el mundo es cómo se comportan estas herramientas frente al diagnóstico confirmado. Esa respuesta la tiene usted.**"

**Fuentes:**
- Armato S.G. III et al. *The LIDC and IDRI*. Med Phys. 2011. https://doi.org/10.1118/1.3528204
- *The LUNA25 Challenge*. Radiology: Artificial Intelligence. 2026, e260179. https://pubs.rsna.org/doi/10.1148/ryai.260179
- Tushar F.I., Adamo S., Rubin G.D. arXiv 2608.07857, 2026. https://arxiv.org/abs/2608.07857

### Acto 6. Por qué la necesitamos (2 minutos)

> "Tenemos la plataforma, el visor, el informe y el modelo. Lo que no tenemos, y ningún grupo de ingenieros puede inventar, es **la verdad confirmada por patología**. Con usted, OncoScan pasa de ser un proyecto que imita la opinión de un radiólogo a uno que aprende de lo que de verdad dijo el microscopio."

Luego pasar a las preguntas (Parte 5) y cerrar con las propuestas (Parte 6).

---

## Parte 3. Protocolos y estándares implementados

| Estándar o norma | Qué hace OncoScan | Dónde se ve |
|---|---|---|
| **DICOM PS3.15, Anexo E** (anonimización) | Borra nombre, documento, institución y médicos del archivo, y conserva los datos físicos de la imagen | Al subir un estudio; certificado de anonimización |
| **Ley 1581 de 2012** (datos sensibles de salud) | Consentimiento explícito, datos anónimos y código de paciente irreversible | Registro y subida |
| **Resolución 1995 de 1999** (historia clínica) | Referencia para el manejo del registro | Página del modelo, referencias |
| **ACR Lung-RADS v2022** | Categorías 0 a 4X, asignadas solo por el especialista | Valoración e informe |
| **GPC No. 36, MinSalud 2014** | Referencia de tamización y abordaje del nódulo | Informe y página del modelo |
| **ACCP 2013 y Fleischner 2017** | Referencias de probabilidad de malignidad y seguimiento | Página del modelo |
| **Decreto 4725 de 2005** (dispositivos médicos) | Se declara que OncoScan no es dispositivo médico | Avisos en toda la plataforma |
| **Lectura ciega** (buena práctica contra el sesgo hacia la máquina) | El médico opina antes de ver a la IA | Detalle del estudio |

Enlaces:
- DICOM PS3.15: https://dicom.nema.org/medical/dicom/current/output/chtml/part15/chapter_E.html
- Ley 1581: https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=49981
- Lung-RADS: https://www.acr.org/Clinical-Resources/Clinical-Tools-and-Reference/Reporting-and-Data-Systems/Lung-RADS
- GPC 36: https://minsalud.gov.co/sites/rid/Lists/BibliotecaDigital/RIDE/DE/CA/gpc-cancer-pulmon-profesionales.pdf
- ACCP 2013: https://doi.org/10.1378/chest.12-2351
- Fleischner 2017: https://doi.org/10.1148/radiol.2017161659

---

## Parte 4. Indicadores (para responder si preguntan)

| Indicador | Valor | Cómo explicarlo |
|---|---|---|
| Datos de entrenamiento | LIDC-IDRI, 1.018 tomografías, 4 radiólogos | "Base pública de referencia mundial" |
| Separación de la prueba | 56 pacientes nunca vistos (357 imágenes) | "Examen con pacientes nuevos, no con los mismos del entrenamiento" |
| Sensibilidad | 95,07 % (193 de 203) | "De cada 20 nódulos, se le escapa 1" |
| Especificidad | 85,71 % (132 de 154) | "De cada 7 imágenes sanas, marca 1 de más" |
| Exactitud | 91,04 % | — |
| AUC | 0,968 | "Qué tan bien separa con y sin nódulo, de 0,5 (azar) a 1 (perfecto)" |
| Umbral elegido | 0,35 | "Lo pusimos bajo a propósito: preferimos revisar de más que dejar pasar" |
| Modelo en la plataforma hoy | v1.2 | "La versión v2 se publicará cuando termine su validación" |

**Lo que no se debe decir:**
- "La IA diagnostica cáncer."
- "Detecta cáncer con 95 % (o 99 %) de precisión."
- "Reemplaza al radiólogo o al patólogo."
- "Está certificada."

**Lo que sí se puede decir:**
- "Apoya al especialista, que siempre decide."
- "Encuentra el 95 % de los nódulos en nuestra prueba de laboratorio."
- "Nuestro siguiente paso es medirla frente a diagnósticos confirmados."

---

## Parte 5. Preguntas para la patóloga

Son para aprovechar su experiencia, no para examinarla. Elegir 5 o 6 según el tiempo.

**Sobre la verdad diagnóstica**
1. De los nódulos que llegan a biopsia en su institución, ¿qué proporción resulta maligna y cuál benigna, más o menos?
2. ¿Cuáles son los "impostores" benignos más frecuentes en nuestra población: granulomas por tuberculosis, histoplasmosis, hamartomas? ¿Cree que eso hace distinta a Colombia frente a las bases de datos de EE. UU. con las que se entrenan estos sistemas?
3. ¿Qué porcentaje de biopsias resulta no diagnóstica o insuficiente, y qué pasa con esos pacientes?
4. ¿Cómo llega hoy la muestra a su laboratorio: biopsia guiada por tomografía, broncoscopia, cirugía? ¿Qué información de la imagen le gustaría recibir con ella y hoy no le llega?

**Sobre los tiempos y la ruta del paciente**
5. Desde que el radiólogo ve el nódulo hasta que usted firma el informe, ¿cuánto tiempo pasa? ¿Dónde se pierde más tiempo?
6. ¿Cuánto tarda y qué tan accesible es el estudio molecular (EGFR, ALK, PD-L1) para nuestros pacientes?

**Sobre una posible colaboración**
7. ¿Su institución guarda la relación entre la tomografía y el resultado de patología? ¿Sería posible, con aval del comité de ética, cruzar casos antiguos de forma anónima?
8. ¿Más o menos cuántos casos de nódulo pulmonar con diagnóstico histológico ven al año?
9. Mostramos un clasificador de subtipos histológicos a partir de la tomografía. Con su experiencia, ¿qué tan razonable le parece? ¿Qué rasgos de imagen cree que sí se relacionan con el subtipo?
10. ¿Le parece correcta la sección de patología de nuestro informe (marcadores TTF-1, p40, Napsina A, EGFR, ALK, ROS1, PD-L1)? ¿Qué cambiaría?
11. ¿Su laboratorio digitaliza láminas? ¿Lo ve como algo cercano?
12. ¿Qué tendría que demostrar una herramienta así para que usted confiara en ella? ¿Y qué la haría desconfiar de inmediato?

---

## Parte 6. Dos propuestas para el futuro

### Propuesta 1. "Del escáner al microscopio": validar OncoScan con diagnósticos confirmados

**En una frase:** comprobar, con casos reales ya cerrados de su institución, si lo que OncoScan señala coincide con lo que dijo el microscopio.

**Por qué importa:** hoy casi todos los sistemas de este tipo en el mundo aprenden de la **opinión** de radiólogos. Muy pocos se comparan con el **diagnóstico confirmado**, y con población colombiana es una pregunta por responder. Es una pregunta abierta, publicable y útil.

**Cómo sería:**
- Estudio **retrospectivo**: solo casos antiguos, con diagnóstico ya cerrado. No toca a ningún paciente ni cambia ninguna decisión clínica.
- Entre **100 y 200 casos** de nódulo pulmonar con tomografía y resultado de patología.
- Los datos salen anónimos desde el origen, con aval del comité de ética.
- Medimos tres cosas: si el sistema acierta frente a la patología, en qué casos se equivoca (por ejemplo, granulomas) y si sabe decir **"no estoy seguro, revíselo usted"** cuando debe.

**Qué le pedimos:** su guía experta, acceso a casos con aval institucional y su criterio para clasificar los resultados.

**Qué gana ella y su equipo:**
- **Coautoría** en un artículo científico. El profesor Sanclemente ya trabaja con nosotros en el manuscrito.
- Una herramienta que conoce y que se ajusta a la realidad de su laboratorio.
- Ser referente local en la unión de radiología, patología e inteligencia artificial.

**Plazo orientativo:** 4 a 6 meses desde el aval del comité de ética.

**Primer paso:** una reunión corta con quien maneje los datos de su institución para saber si la información existe y cómo se pide.

### Propuesta 2. Cerrar el ciclo: que la respuesta de patología vuelva al sistema y sirva para enseñar

**En una frase:** que cada diagnóstico de patología regrese a OncoScan, para que el sistema aprenda de sus aciertos y errores y esos casos sirvan para formar a nuevos especialistas.

**Por qué importa:** hoy el radiólogo casi nunca se entera de si acertó, y la IA tampoco. Cerrar ese ciclo es lo que convierte una herramienta estática en una que mejora con el tiempo.

**Cómo sería:**
- **Fase A (piloto silencioso):** OncoScan funciona en paralelo, sin intervenir en las decisiones. Cuando llega un resultado de patología, se registra junto al caso. Así medimos el rendimiento en condiciones reales sin ningún riesgo para el paciente.
- **Fase B (formación):** los casos cerrados se convierten en un **banco docente** dentro del modo práctica: residentes de radiología y patología ven la imagen, opinan y luego comparan con el diagnóstico real.
- **Fase C (a futuro):** si su laboratorio digitaliza láminas, unir la imagen del pulmón con la del microscopio en un mismo caso. Ese es el horizonte más ambicioso y el más novedoso.

**Qué le pedimos:** acompañar el diseño del formato en que vuelve el resultado de patología y orientar el banco docente.

**Qué gana ella y su equipo:**
- Retroalimentación directa sobre la calidad de las biopsias y de la ruta del paciente.
- Material docente propio y actualizado.
- Una línea de investigación de largo plazo con varios artículos posibles.

**Plazo orientativo:** 12 meses. Empieza cuando la Propuesta 1 demuestre que los datos existen y se pueden usar.

### Cómo cerrar la reunión

> "No le pedimos que confíe en la IA. Le pedimos que nos ayude a ponerla a prueba con la única verdad que importa, la suya. Si le parece, el siguiente paso es [Propuesta 1, primer paso], y nos comprometemos a traerle en dos semanas un protocolo de una página para revisarlo juntos."

---

## Pendientes antes de entrar

- [ ] Recorrido manual de 10 minutos con la cuenta de demo (la plataforma de datos puede tardar en despertar la primera vez).
- [ ] Caso de prueba ya cargado y con valoración guardada.
- [ ] Confirmar el enlace del video y que se reproduzca sin internet.
- [ ] Tener abiertas las capturas de respaldo.
- [ ] Llevar anotadas las preguntas elegidas de la Parte 5.
