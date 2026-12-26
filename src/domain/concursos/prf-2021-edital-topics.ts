/**
 * Tópicos detalhados do modelo PRF 2021 (um modelo do catálogo — a
 * estrutura é genérica, ver `concurso-template-topics.ts`).
 *
 * FONTE (única, verificável): Edital Concurso PRF nº 1, de 18/01/2021
 * (Cebraspe), item 24.2.1 (objetos de avaliação), JÁ COM a retificação
 * do Edital Concurso PRF nº 2, de 26/01/2021, que alterou o conteúdo de
 * Legislação de Trânsito (lista de resoluções do CONTRAN do item 3) e
 * de Direito Penal. Fonte oficial da retificação:
 * https://cdn.cebraspe.org.br/concursos/PRF_21/arquivos/ED_2_PRF_2021_RETIFICACAO.PDF
 *
 * Conferência em 26/12/2026: o texto item a item foi cruzado entre o
 * edital verticalizado do Tec Concursos (guia PRF 2021) e o do Nominato
 * — idênticos — e os trechos retificados foram conferidos no PDF
 * oficial acima. Nenhum tópico foi inventado, resumido ou dividido:
 * cada item/subitem numerado do edital é um tópico (inclusive os itens
 * "pai", como no verticalizado), e o item 3 de Legislação de Trânsito
 * continua UM tópico com a lista completa de resoluções, como no edital.
 *
 * Língua Estrangeira é uma disciplina só: entram apenas os 2 tópicos do
 * idioma escolhido (Inglês ou Espanhol), nunca os 4.
 */

import type {
  ConcursoTemplateTopic,
  ConcursoTemplateTopicsDef,
} from "./concurso-template-topics"

const t = (code: string, title: string): ConcursoTemplateTopic => ({
  code,
  title,
})

export const PRF_2021_TOPICS: ConcursoTemplateTopicsDef = {
  topicsSource: {
    label:
      "Edital Concurso PRF nº 1, de 18/01/2021 (Cebraspe), item 24.2.1, com a retificação do Edital nº 2, de 26/01/2021",
    url: "https://cdn.cebraspe.org.br/concursos/PRF_21/arquivos/ED_2_PRF_2021_RETIFICACAO.PDF",
    detail:
      "Retificação aplicada em Legislação de Trânsito (resoluções CONTRAN) e Direito Penal; conferido item a item em 26/12/2026.",
  },
  foreignLanguageTopics: {
    Inglês: [
      t("1", "Compreensão de texto escrito em língua inglesa."),
      t(
        "2",
        "Itens gramaticais relevantes para a compreensão dos conteúdos semânticos.",
      ),
    ],
    Espanhol: [
      t("1", "Compreensão de texto escrito em língua espanhola."),
      t(
        "2",
        "Itens gramaticais relevantes para a compreensão dos conteúdos semânticos.",
      ),
    ],
  },
  topicsByDiscipline: {
    "Língua Portuguesa": [
      t("1", "Compreensão e interpretação de textos de gêneros variados."),
      t("2", "Reconhecimento de tipos e gêneros textuais."),
      t("3", "Domínio da ortografia oficial."),
      t("4", "Domínio dos mecanismos de coesão textual."),
      t(
        "4.1",
        "Emprego de elementos de referenciação, substituição e repetição, de conectores e de outros elementos de sequenciação textual.",
      ),
      t("4.2", "Emprego de tempos e modos verbais."),
      t("5", "Domínio da estrutura morfossintática do período."),
      t("5.1", "Emprego das classes de palavras."),
      t(
        "5.2",
        "Relações de coordenação entre orações e entre termos da oração.",
      ),
      t(
        "5.3",
        "Relações de subordinação entre orações e entre termos da oração.",
      ),
      t("5.4", "Emprego dos sinais de pontuação."),
      t("5.5", "Concordância verbal e nominal."),
      t("5.6", "Regência verbal e nominal."),
      t("5.7", "Emprego do sinal indicativo de crase."),
      t("5.8", "Colocação dos pronomes átonos."),
      t("6", "Reescrita de frases e parágrafos do texto."),
      t("6.1", "Significação das palavras."),
      t("6.2", "Substituição de palavras ou de trechos de texto."),
      t("6.3", "Reorganização da estrutura de orações e de períodos do texto."),
      t(
        "6.4",
        "Reescrita de textos de diferentes gêneros e níveis de formalidade.",
      ),
      t(
        "7",
        "Correspondência oficial (conforme Manual de Redação da Presidência da República).",
      ),
      t("7.1", "Aspectos gerais da redação oficial."),
      t("7.2", "Finalidade dos expedientes oficiais."),
      t("7.3", "Adequação da linguagem ao tipo de documento."),
      t("7.4", "Adequação do formato do texto ao gênero."),
    ],
    "Raciocínio Lógico-Matemático": [
      t(
        "1",
        "Modelagem de situações-problema por meio de equações do 1º e 2º graus e sistemas lineares.",
      ),
      t("2", "Noção de função."),
      t("2.1", "Análise gráfica."),
      t("2.2", "Funções afim, quadrática, exponencial e logarítmica."),
      t("2.3", "Aplicações."),
      t("3", "Taxas de variação de grandezas."),
      t("3.1", "Razão e proporção com aplicações."),
      t("3.2", "Regra de três simples e composta."),
      t("4", "Porcentagem."),
      t("5", "Regularidades e padrões em sequências."),
      t("5.1", "Sequências numéricas."),
      t("5.2", "Progressão aritmética e progressão geométrica."),
      t("6", "Noções básicas de contagem, probabilidade e estatística."),
      t("7", "Descrição e análise de dados."),
      t(
        "7.1",
        "Leitura e interpretação de tabelas e gráficos apresentados em diferentes linguagens e representações.",
      ),
      t("7.2", "Cálculo de médias e análise de desvios de conjuntos de dados."),
      t("8", "Noções básicas de teoria dos conjuntos."),
      t(
        "9",
        "Análise e interpretação de diferentes representações de figuras planas, como desenhos, mapas e plantas.",
      ),
      t("9.1", "Utilização de escalas."),
      t("9.2", "Visualização de figuras espaciais em diferentes posições."),
      t("9.3", "Representações bidimensionais de projeções, planificações e cortes."),
      t("10", "Métrica."),
      t("10.1", "Áreas e volumes."),
      t("10.2", "Estimativas."),
      t("10.3", "Aplicações."),
    ],
    Informática: [
      t("1", "Conceito de internet e intranet."),
      t(
        "2",
        "Conceitos e modos de utilização de tecnologias, ferramentas, aplicativos e procedimentos associados a internet/intranet.",
      ),
      t(
        "2.1",
        "Ferramentas e aplicativos comerciais de navegação, de correio eletrônico, de grupos de discussão, de busca, de pesquisa, de redes sociais e ferramentas colaborativas.",
      ),
      t("2.2", "Noções de sistema operacional (ambiente Windows)."),
      t(
        "2.3",
        "Acesso a distância a computadores, transferência de informação e arquivos, aplicativos de áudio, vídeo e multimídia.",
      ),
      t("3", "Transformação digital."),
      t("3.1", "Internet das coisas (IoT)."),
      t("3.2", "Big data."),
      t("3.3", "Inteligência artificial."),
      t("4", "Conceitos de proteção e segurança."),
      t("4.1", "Noções de vírus, worms, phishing e pragas virtuais."),
      t("4.2", "Aplicativos para segurança (antivírus, firewall, anti-spyware, VPN, etc.)."),
      t("5", "Computação na nuvem (cloud computing)."),
    ],
    Física: [
      t("1", "Cinemática escalar, cinemática vetorial."),
      t("2", "Movimento circular."),
      t("3", "Leis de Newton e suas aplicações."),
      t("4", "Trabalho."),
      t("5", "Potência."),
      t("6", "Energia cinética, energia potencial, atrito."),
      t("7", "Conservação de energia e suas transformações."),
      t("8", "Quantidade de movimento e conservação da quantidade de movimento, impulso."),
      t("9", "Colisões."),
    ],
    "Ética e Cidadania": [
      t("1", "Ética e moral."),
      t("2", "Ética, princípios e valores."),
      t("3", "Ética e função pública: integridade."),
      t("4", "Ética no setor público."),
      t("4.1", "Princípios da Administração Pública: moralidade (art. 37 da CF)."),
      t(
        "4.2",
        "Deveres dos servidores públicos: moralidade administrativa (Lei nº 8.112/1990, art. 116, IX).",
      ),
      t(
        "4.3",
        "Política de governança da administração pública federal (Decreto nº 9.203/2017).",
      ),
      t("4.4", "Promoção da ética e de regras de conduta para servidores."),
      t(
        "4.4.1",
        "Código de Ética Profissional do Servidor Público Civil do Poder Executivo Federal (Decreto nº 1.171/1994).",
      ),
      t(
        "4.4.2",
        "Sistema de Gestão da Ética do Poder Executivo Federal e Comissões de Ética (Decreto nº 6.029/2007).",
      ),
      t(
        "4.4.3",
        "Código de Conduta da Alta Administração Federal (Exposição de Motivos nº 37/2000).",
      ),
      t("5", "Ética e democracia: exercício da cidadania."),
      t(
        "5.1",
        "Promoção da transparência ativa e do acesso à informação (Lei nº 12.527/2011 e Decreto nº 7.724/2012).",
      ),
      t(
        "5.2",
        "Tratamento de conflitos de interesses e nepotismo (Lei nº 12.813/2013 e Decreto nº 7.203/2010).",
      ),
    ],
    Geopolítica: [
      t("1", "O Brasil político: nação e território."),
      t("2", "Organização do Estado Brasileiro."),
      t("3", "A divisão interregional do trabalho e da produção no Brasil."),
      t("4", "A estrutura urbana brasileira e as grandes metrópoles."),
      t("5", "Distribuição espacial da população no Brasil e movimentos migratórios internos."),
      t("6", "Integração entre indústria e estrutura urbana e setor agrícola no Brasil."),
      t("7", "Rede de transporte no Brasil: modais e principais infraestruturas."),
      t("8", "A integração do Brasil ao processo de internacionalização da economia."),
      t("9", "Geografia e gestão ambiental."),
      t("10", "Macrodivisão natural do espaço brasileiro: biomas, domínios e ecossistemas."),
    ],
    "Legislação de Trânsito": [
      t(
        "1",
        "Lei nº 9.503/1997 (Código de Trânsito Brasileiro) e suas alterações, inclusive as da Lei nº 14.071/2020.",
      ),
      t("2", "Lei nº 5.970/1973."),
      t(
        "3",
        "Resoluções do Conselho Nacional de Trânsito (CONTRAN) e suas alterações: 04/1998; 14/1998; 24/1998; 36/1998; 92/1999, exceto os anexos; 110/2000; 160/2004; 210/2006; 211/2006; 216/2006; 227/2007, exceto os anexos; 253/2007; 254/2007; 290/2008; 349/2010; 360/2010; 432/2013; 441/2013; 471/2013; 508/2014; 520/2015; 525/2015; 552/2015, exceto os anexos; 561/2015, exceto as fichas; 667/2017, exceto os anexos; 735/2018, exceto os anexos; 740/2018; 780/2019; 789/2020, Anexo I; 798/2020; 803/2020; 806/2020; 809/2020; 810/2020.",
      ),
    ],
    "Direito Administrativo": [
      t("1", "Noções de organização administrativa."),
      t("1.1", "Centralização, descentralização, concentração e desconcentração."),
      t("1.2", "Administração direta e indireta."),
      t(
        "1.3",
        "Autarquias, fundações, empresas públicas e sociedades de economia mista.",
      ),
      t("2", "Ato administrativo."),
      t("2.1", "Conceito, requisitos, atributos, classificação e espécies."),
      t("3", "Agentes públicos."),
      t("3.1", "Legislação pertinente."),
      t("3.1.1", "Lei nº 8.112/1990 e suas alterações."),
      t("3.1.2", "Disposições constitucionais aplicáveis."),
      t("3.2", "Disposições doutrinárias."),
      t("3.2.1", "Conceito."),
      t("3.2.2", "Espécies."),
      t("3.2.3", "Cargo, emprego e função pública."),
      t("3.3", "Carreira de policial rodoviário federal."),
      t("3.3.1", "Lei nº 9.654/1998 e suas alterações (carreira de PRF)."),
      t("3.3.2", "Lei nº 12.855/2013 (indenização fronteiras)."),
      t("3.3.3", "Lei nº 13.712/2018 (indenização PRF)."),
      t("3.3.4", "Decreto nº 8.282/2014 (carreira de PRF)."),
      t("4", "Poderes administrativos."),
      t("4.1", "Hierárquico, disciplinar, regulamentar e de polícia."),
      t("4.2", "Uso e abuso do poder."),
      t("5", "Licitação."),
      t("5.1", "Princípios."),
      t("5.2", "Contratação direta: dispensa e inexigibilidade."),
      t("5.3", "Modalidades."),
      t("5.4", "Tipos."),
      t("5.5", "Procedimento."),
      t("6", "Controle da Administração Pública."),
      t("6.1", "Controle exercido pela Administração Pública."),
      t("6.2", "Controle judicial."),
      t("6.3", "Controle legislativo."),
      t("7", "Responsabilidade civil do Estado."),
      t("7.1", "Responsabilidade civil do Estado no direito brasileiro."),
      t("7.1.1", "Responsabilidade por ato comissivo do Estado."),
      t("7.1.2", "Responsabilidade por omissão do Estado."),
      t("7.2", "Requisitos para a demonstração da responsabilidade do Estado."),
      t("7.3", "Causas excludentes e atenuantes da responsabilidade do Estado."),
      t("8", "Regime jurídico-administrativo."),
      t("8.1", "Conceito."),
      t("8.2", "Princípios expressos e implícitos da Administração Pública."),
    ],
    "Direito Constitucional": [
      t("1", "Poder constituinte."),
      t("1.1", "Fundamentos do poder constituinte."),
      t("1.2", "Poder constituinte originário e derivado."),
      t("1.3", "Reforma e revisão constitucionais."),
      t("1.4", "Limitação do poder de revisão."),
      t("1.5", "Emendas à Constituição."),
      t("2", "Fundamentos constitucionais dos direitos e deveres fundamentais."),
      t("2.1", "Direitos e deveres individuais e coletivos."),
      t(
        "2.2",
        "Direito à vida, à liberdade, à igualdade, à segurança e à propriedade.",
      ),
      t("2.3", "Direitos sociais, nacionalidade, cidadania e direitos políticos."),
      t("2.4", "Garantias constitucionais individuais."),
      t("2.5", "Garantias dos direitos coletivos, sociais e políticos."),
      t("2.6", "Remédios constitucionais."),
      t("3", "Poder Executivo."),
      t("3.1", "Forma e sistema de governo."),
      t("3.2", "Chefia de Estado e chefia de governo."),
      t("3.3", "Atribuições e responsabilidades do presidente da República."),
      t("3.4", "Da União: bens e competências (arts. 20 a 24 da CF)."),
      t("4", "Defesa do Estado e das instituições democráticas."),
      t("4.1", "Forças Armadas (art. 142, CF)."),
      t("4.2", "Segurança pública (art. 144 da CF)."),
      t("4.3", "Organização da segurança pública."),
      t("4.4", "Atribuições constitucionais da Polícia Rodoviária Federal."),
      t("5", "Ordem social."),
      t("5.1", "Base e objetivos da ordem social."),
      t("5.2", "Seguridade social."),
      t("5.3", "Meio ambiente."),
      t("5.4", "Família, criança, adolescente, idoso, índio."),
    ],
    "Direito Penal": [
      t("1", "Princípios básicos."),
      t("2", "Aplicação da lei penal."),
      t("2.1", "Lei penal no tempo."),
      t("2.1.1", "Tempo do crime."),
      t("2.1.2", "Conflito de leis penais no tempo."),
      t("2.2", "Lei penal no espaço."),
      t("2.2.1", "Lugar do crime."),
      t("2.2.2", "Territorialidade."),
      t("2.2.3", "Extraterritorialidade."),
      t("3", "Tipicidade."),
      t("3.1", "Crime doloso e crime culposo."),
      t("3.2", "Erro de tipo."),
      t("3.3", "Crime consumado e tentado."),
      t("3.4", "Crime impossível."),
      t("3.5", "Punibilidade e causas de extinção."),
      t("4", "Ilicitude."),
      t("4.1", "Causas de exclusão da ilicitude."),
      t("4.2", "Excesso punível."),
      t("5", "Culpabilidade."),
      t("5.1", "Causas de exclusão da culpabilidade."),
      t("5.2", "Imputabilidade."),
      t("5.3", "Erro de proibição."),
      t("6", "Crimes."),
      t("6.1", "Crimes contra a pessoa."),
      t("6.2", "Crimes contra o patrimônio."),
      t("6.3", "Crimes contra a dignidade sexual."),
      t("6.4", "Crimes contra a incolumidade pública."),
      t("6.5", "Crimes contra a fé pública."),
      t("6.6", "Crimes contra a Administração Pública."),
    ],
    "Direito Processual Penal": [
      t("1", "Ação penal."),
      t("1.1", "Conceito."),
      t("1.2", "Características."),
      t("1.3", "Espécies."),
      t("1.4", "Condições."),
      t("2", "Termo Circunstanciado de Ocorrência (Lei nº 9.099/1995)."),
      t("2.1", "Atos processuais: forma, lugar e tempo."),
      t("3", "Prova."),
      t("3.1", "Conceito, objeto, classificação."),
      t("3.2", "Preservação de local de crime."),
      t("3.3", "Requisitos e ônus da prova."),
      t("3.4", "Provas ilícitas."),
      t(
        "3.5",
        "Meios de prova: pericial, interrogatório, confissão, perguntas ao ofendido, testemunhas, reconhecimento de pessoas e coisas, acareação, documentos, indícios.",
      ),
      t(
        "3.6",
        "Busca e apreensão: pessoal, domiciliar, requisitos, restrições, horários.",
      ),
      t("4", "Prisão."),
      t("4.1", "Conceito, formalidades, espécies e mandado de prisão e cumprimento."),
      t("4.2", "Prisão em flagrante."),
      t(
        "5",
        "Identificação Criminal (art. 5º, LVIII, da Constituição Federal e art. 3º da Lei nº 12.037/2009).",
      ),
      t("6", "Diligências Investigatórias (art. 6º e 13 do CPP)."),
    ],
    "Legislação Especial": [
      t("1", "Lei nº 5.553/1968 e Lei nº 12.037/2009."),
      t("2", "Lei nº 8.069/1990 e suas alterações."),
      t("3", "Lei nº 8.072/1990 e suas alterações."),
      t("4", "Decreto nº 1.655/1995 e art. 47 do Decreto nº 9.662/2019."),
      t("5", "Lei nº 9.099/1995 e suas alterações."),
      t("6", "Lei nº 9.455/1997 e suas alterações."),
      t("7", "Lei nº 9.605/1998 e suas alterações: Capítulos III e V."),
      t("8", "Lei nº 10.826/2003 e suas alterações: Capítulo IV."),
      t("9", "Lei nº 11.343/2006 e suas alterações."),
      t("10", "Lei nº 12.850/2013 e suas alterações."),
      t("11", "Lei nº 13.675/2018."),
      t("12", "Lei nº 13.869/2019."),
    ],
    "Direitos Humanos": [
      t("1", "Direitos humanos na Constituição Federal."),
      t(
        "1.1",
        "A Constituição Federal e os tratados internacionais de direitos humanos.",
      ),
      t("2", "Declaração Universal dos Direitos Humanos."),
      t("3", "Convenção Americana sobre Direitos Humanos (Decreto nº 678/1992)."),
    ],
  },
}
