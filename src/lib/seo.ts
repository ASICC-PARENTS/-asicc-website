import type { Lang } from '../i18n/ui';

export const SITE_NAME = 'ASICC Courbevoie';
export const LEGAL_NAME = 'Association de la Section Internationale Coréenne à Courbevoie';
export const HOME_TITLE: Record<Lang, string> = {
  fr: 'ASICC Parents | Section internationale coréenne de Courbevoie',
  ko: '쿠르브부아 한국어 국제섹션 학부모협회 | ASICC Parents',
};
export const HOME_DESCRIPTION: Record<Lang, string> = {
  fr: "Site officiel de l’ASICC (Association de la Section Internationale Coréenne à Courbevoie), association des parents d’élèves de la maternelle au collège. Informations, admissions et actualités.",
  ko: '프랑스 파리 인근 쿠르브부아(Courbevoie) 공립학교의 한국어 국제섹션 학부모협회 ASICC 공식 홈페이지입니다. 유치원·초등학교·중학교 교육과정, 입학 안내와 설명회, 협회 소식을 확인하세요.',
};


type PageMeta = Record<Lang, { title: string; description: string }>;

/** Route-specific search descriptions, aligned with each public page's actual content. */
export const PUBLIC_PAGE_SEO: Record<string, PageMeta> = {
  'section/': {
    ko: {
      title: '프랑스 한국어 국제섹션 안내 – 쿠르브부아 학교와 교육과정 | ASICC',
      description: '프랑스 공립학교 한국어 국제섹션이란? 파리 인근 쿠르브부아 유치원·초등학교·중학교의 운영 학교, 한국어 교육과정과 프랑스 교육제도 속 국제섹션을 소개합니다.',
    },
    fr: {
      title: 'Section internationale coréenne à Courbevoie : écoles et enseignements | ASICC',
      description: 'Découvrez la section internationale coréenne des établissements publics de Courbevoie, ses écoles maternelle et élémentaire, son collège et ses enseignements.',
    },
  },
  'admission/': {
    ko: {
      title: '한국어 국제섹션 입학 안내 – 쿠르브부아 유치원·초등·중학교 | ASICC',
      description: '프랑스 쿠르브부아 한국어 국제섹션 신입생 모집, 입학설명회, 지원 자격과 절차, 베르사유 교육청 공식 입학 지원서 안내를 학부모협회 ASICC에서 확인하세요.',
    },
    fr: {
      title: 'Admissions en section internationale coréenne de Courbevoie | ASICC',
      description: 'Informations pratiques pour les familles : candidature en maternelle, élémentaire et collège, réunions de présentation et démarches officielles auprès de l’académie de Versailles.',
    },
  },
  'section/guide/': {
    ko: {
      title: '프랑스 공립학교 학교생활 가이드 – 한국어 국제섹션 학부모 | ASICC',
      description: '한국어 국제섹션 가정을 위한 프랑스 공립학교 생활 안내. 프랑스 학제, 학교생활, 학부모 행정 절차와 쿠르브부아 학교에 관한 실용 정보를 정리했습니다.',
    },
    fr: {
      title: 'Guide de la vie scolaire pour les parents de la section coréenne | ASICC',
      description: 'Repères pratiques sur l’école publique française, le quotidien scolaire et les démarches des familles à Courbevoie.',
    },
  },
  'about/': {
    ko: {
      title: '쿠르브부아 한국어 국제섹션 학부모협회 소개 | ASICC Parents',
      description: 'ASICC는 프랑스 쿠르브부아 한국어 국제섹션 유치원·초등학교·중학교 학부모들이 설립한 비영리 협회입니다. 협회의 목적, 활동 및 학부모 참여에 대해 알아보세요.',
    },
    fr: {
      title: 'Association des parents de la section internationale coréenne | ASICC Courbevoie',
      description: 'Découvrez l’association loi 1901 des parents d’élèves de la section internationale coréenne de Courbevoie, ses missions, ses activités et son engagement auprès des familles.',
    },
  },
};

/** Public identity only. No membership or private data is embedded. */
export const homeStructuredData = (root: string) => JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': root + '#website',
      url: root,
      name: SITE_NAME,
      alternateName: ['ASICC', 'ASICC Parents', 'asicc-parents.fr'],
      inLanguage: ['fr', 'ko'],
      publisher: { '@id': root + '#organization' },
    },
    {
      '@type': 'Organization',
      '@id': root + '#organization',
      name: LEGAL_NAME,
      alternateName: ['ASICC', 'ASICC Parents', SITE_NAME, '쿠르브부아 한국어 국제섹션 학부모협회'],
      url: root,
      logo: new URL('bazaar-email-logo.png', root).href,
    },
  ],
});
