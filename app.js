/* =========================================================================
   KONUŞMA — Türkçe nutq imtihoni platformasi
   ---------------------------------------------------------------------
   BU YERDA VAQTLARNI SOZLASH MUMKIN.
   PDF namunada 1.2-qism uchun faqat "45 soniya tayyorgarlik" berilgan,
   gapirish vaqti aniq ko'rsatilmagan edi — shuning uchun quyida 2 daqiqa
   (2-bo'lim va 3-bo'lim bilan bir xil) qilib qo'yilgan. Xohlasangiz shu
   raqamni o'zgartiring, boshqa hech narsani tuzatish shart emas.
   ========================================================================= */
const CONFIG = {
  bolim1_qism1: { prepSec: 5,  speakSec: 30  },   // har bir savol ALOHIDA ko'rsatiladi
  bolim1_qism2: { prepSec: 45, speakSec: 120 },   // 3 savol BIRGA ko'rinadi
  bolim2:       { prepSec: 60, speakSec: 120 },
  bolim3:       { prepSec: 60, speakSec: 120 },
};

CONFIG.speechLang = 'tr-TR';              // ovozni matnga aylantirish tili
CONFIG.scoringModel = 'claude-sonnet-5-5';   // faqat to'g'ridan-to'g'ri (API kalit bilan) rejimda ishlatiladi

const RING_CIRCUMFERENCE = 2 * Math.PI * 98; // matches r=98 in the SVG
const FIELD_NAMES = ['q111','q112','q113','q121','q122','q123','q21','q22','q23','topic3','pro3','con3'];
const IMAGE_NAMES = ['img12a','img12b','img2'];

/* ---------------------------------------------------------------------
   State
   --------------------------------------------------------------------- */
const state = {
  images: {},          // { img12a, img12b, img2 } -> dataURL
  steps: [],
  studentName: '',
  mediaStream: null,
  mediaRecorder: null,
  currentChunks: [],
  recordings: [],       // { id, label, blob }
  countdownTimer: null,
  active: null,          // { stepIndex, phase, step }
  remaining: 0,
  total: 0,
  paused: false,
  examInProgress: false,
  audioCtx: null,
  analyser: null,
  meterActive: false,
  meterRAF: null,
  transcripts: {},       // { stepId: 'aytilgan matn' }
  sttSession: null,
  recognition: null,
  recWanted: false,
  sttError: '',
  scoreReport: '',
};

/* ---------------------------------------------------------------------
   Elements
   --------------------------------------------------------------------- */
const el = {
  wallClock: document.getElementById('wallClock'),

  browserWarning: document.getElementById('browserWarning'),

  setupView: document.getElementById('setupView'),
  examView: document.getElementById('examView'),
  resultsView: document.getElementById('resultsView'),

  setupForm: document.getElementById('setupForm'),
  clearFormBtn: document.getElementById('clearFormBtn'),
  saveTemplateBtn: document.getElementById('saveTemplateBtn'),
  loadTemplateBtn: document.getElementById('loadTemplateBtn'),
  loadTemplateInput: document.getElementById('loadTemplateInput'),
  saveExamBtn: document.getElementById('saveExamBtn'),
  savedExamsSelect: document.getElementById('savedExamsSelect'),
  startSavedExamBtn: document.getElementById('startSavedExamBtn'),
  deleteSavedExamBtn: document.getElementById('deleteSavedExamBtn'),

  examSectionLabel: document.getElementById('examSectionLabel'),
  examQuestionIndex: document.getElementById('examQuestionIndex'),
  examStage: document.getElementById('examStage'),
  examImageWrap: document.getElementById('examImageWrap'),
  examQuestions: document.getElementById('examQuestions'),
  examPrecheck: document.getElementById('examPrecheck'),
  studentNameInput: document.getElementById('studentNameInput'),
  precheckError: document.getElementById('precheckError'),
  beginExamBtn: document.getElementById('beginExamBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  cancelExamBtn: document.getElementById('cancelExamBtn'),

  ringProgress: document.getElementById('ringProgress'),
  timerPhase: document.getElementById('timerPhase'),
  timerSeconds: document.getElementById('timerSeconds'),
  recDot: document.getElementById('recDot'),
  levelMeter: document.getElementById('levelMeter'),
  levelFill: document.getElementById('levelFill'),

  scoreBox: document.getElementById('scoreBox'),
  sttNote: document.getElementById('sttNote'),
  resultsStudentLine: document.getElementById('resultsStudentLine'),
  recordingsList: document.getElementById('recordingsList'),
  downloadAllBtn: document.getElementById('downloadAllBtn'),
  newExamBtn: document.getElementById('newExamBtn'),
};

/* ---------------------------------------------------------------------
   Browser compatibility check
   --------------------------------------------------------------------- */
if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
  el.browserWarning.classList.remove('hidden');
}

/* ---------------------------------------------------------------------
   Sahifani tasodifan yopib/yangilab qo'yishdan himoya
   --------------------------------------------------------------------- */
window.addEventListener('beforeunload', (e) => {
  if (state.examInProgress) {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ---------------------------------------------------------------------
   Wall clock — vaqtni doimiy ko'rsatib turadi
   --------------------------------------------------------------------- */
function tickWallClock() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  el.wallClock.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}
tickWallClock();
setInterval(tickWallClock, 1000);

/* ---------------------------------------------------------------------
   Image upload preview handling
   --------------------------------------------------------------------- */
function setImagePreview(name, dataUrl) {
  state.images[name] = dataUrl;
  const previewHost = el.setupForm.querySelector(`[data-preview-for="${name}"]`);
  if (previewHost) previewHost.innerHTML = dataUrl ? `<img src="${dataUrl}" alt="Yuklangan rasm">` : '';
}

/* Rasmni brauzerda kichraytirib, JPEG sifatida siqib qaytaradi — shu tufayli
   localStorage tezda to'lib qolmaydi va imtihon sahifasi ham tezroq yuklanadi. */
function compressImageFile(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round(height * (maxDim / width));
            width = maxDim;
          } else {
            width = Math.round(width * (maxDim / height));
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Rasmni o\u2019qib bo\u2019lmadi'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Faylni o\u2019qib bo\u2019lmadi'));
    reader.readAsDataURL(file);
  });
}

function wireImageInput(inputName) {
  const input = el.setupForm.querySelector(`input[name="${inputName}"]`);
  if (!input) return;
  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) {
      delete state.images[inputName];
      setImagePreview(inputName, '');
      return;
    }
    compressImageFile(file)
      .then((dataUrl) => setImagePreview(inputName, dataUrl))
      .catch(() => {
        // Siqib bo'lmasa, asl faylni o'qib qo'yamiz (kamdan-kam holat)
        const reader = new FileReader();
        reader.onload = () => setImagePreview(inputName, reader.result);
        reader.readAsDataURL(file);
      });
  });
}
IMAGE_NAMES.forEach(wireImageInput);

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function linesToList(text) {
  return (text || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function sanitizeFileName(str) {
  const cleaned = (str || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
  return cleaned || 'talaba';
}

/* ---------------------------------------------------------------------
   Namunani saqlash / yuklash (JSON)
   --------------------------------------------------------------------- */
function applyTemplateData(data) {
  FIELD_NAMES.forEach((n) => {
    const input = el.setupForm.querySelector(`[name="${n}"]`);
    if (input && data.fields && typeof data.fields[n] === 'string') input.value = data.fields[n];
  });
  IMAGE_NAMES.forEach((n) => {
    setImagePreview(n, (data.images && data.images[n]) || '');
  });
}

function collectTemplateData() {
  const formData = new FormData(el.setupForm);
  const data = { fields: {}, images: {} };
  FIELD_NAMES.forEach((n) => (data.fields[n] = formData.get(n) || ''));
  IMAGE_NAMES.forEach((n) => {
    if (state.images[n]) data.images[n] = state.images[n];
  });
  return data;
}

el.saveTemplateBtn.addEventListener('click', () => {
  const data = collectTemplateData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'imtihon-shabloni.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

el.loadTemplateBtn.addEventListener('click', () => el.loadTemplateInput.click());

el.loadTemplateInput.addEventListener('change', () => {
  const file = el.loadTemplateInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      applyTemplateData(JSON.parse(reader.result));
    } catch (err) {
      alert("Fayl noto'g'ri formatda. Iltimos, shu platformada saqlangan JSON faylni tanlang.");
    }
  };
  reader.readAsText(file);
  el.loadTemplateInput.value = '';
});

/* ---------------------------------------------------------------------
   Saqlangan imtihonlar — brauzerning localStorage'ida, istalgan payt
   qayta ishlatish uchun (fayl tanlash shart emas)
   --------------------------------------------------------------------- */
const SAVED_EXAMS_KEY = 'konusma_saved_exams';

/* ---------------------------------------------------------------------
   TAYYOR VARIANTLAR — "Konuşma soruları" PDF faylidagi 9 ta imtihon.
   Savollar tayyor; rasmlarni (1.2 uchun 2 ta, 2-bo'lim uchun 1 ta) o'zingiz
   yuklaysiz va "Imtihonni saqlash" bilan rasmli nusxasini saqlab qo'yasiz.
   rasmlar: PDF'dagi fotosuratlar qisqacha tavsifi (qaysi rasm kerakligini eslatadi)
   --------------------------------------------------------------------- */
const PRESET_EXAMS = [
  {
    name: 'Variant 1 · Dronlar',
    q11: ['En güzel tatiliniz hangisiydi?', 'Ülkenizin en büyük şehrini anlatır mısınız?', 'Yoğun bir günün ardından hangi rahatlatıcı aktivitelerden hoşlanırsınız?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Geleneksel şifa uygulamaları modern tıbbi tedavilerle nasıl karşılaştırılır?', 'Her sağlık yaklaşımının faydaları ve sınırlamaları nelerdir?'],
    q2: ['Evinizi tadilat ettiğiniz bir anı anlatın?', 'Bu proje yaşam tarzınızı nasıl etkiledi?', 'İnsanlar neden ev tadilatlarına zaman ayırırlar?'],
    topic: 'Teslimat hizmetlerinde dronlar kullanılmalı.',
    pro: ['Daha hızlı teslimatlar ve daha az trafik sıkışıklığı.', 'Daha az teslimat kamyonu olan şirketler için maliyet tasarrufu.', 'Araç emisyonlarını azalttıkları için çevre dostudurlar.'],
    con: ['Dronlar yerleşim alanlarında mahremiyeti ihlal edebilir.', 'Hava koşulları dron hizmetlerini aksatabilir.', 'Teknolojinin ölçeklenebilirliği hala çok pahalı.'],
  },
  {
    name: 'Variant 2 · Kiralık ev',
    q11: ['En sevdiğiniz özel gün hangisi?', 'Doğum gününüzü genellikle nasıl kutluyorsunuz?', 'Katıldığınız en unutulmaz kutlama hangisi?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Boş zamanınızı bir grup arkadaşla geçirmenin avantajı nedir?', 'Teknoloji insanların boş zamanlarını geçirme biçimlerini nasıl etkiledi?'],
    q2: ['Birinden özür dilemek zorunda kaldığınız bir zamanı anlatın.', 'Özür dilemeden önce ve sonra neler hissettiniz?', 'İnsanların bazen hatalı olduklarını kabul etmeleri neden zordur?'],
    topic: 'Kendi evinizi satın almaktansa kiralık bir evde yaşamak daha iyidir.',
    pro: ['Kiralama uzun vadeli taahhütlere gerek kalmadan taşınma esnekliği sunar.', 'Kiracılar, ev sahibi olmanın getirdiği bakım masraflarından kurtulurlar.', 'Kiracılar birikmelerini seyahat veya yatırım için ayırabilirler.'],
    con: ['Kiralama, istikrarsızlığa ve konut güvensizliğine yol açabilir.', 'Ev sahibi olmak, sermaye ve uzun vadeli finansal yatırım yaratır.', 'Kiracılar, ev sahiplerinin artan maliyetleri ve kısıtlamalarıyla karşı karşıya kalabilir.'],
  },
  {
    name: 'Variant 3 · Müzeler',
    q11: ['Yüzebilir misiniz?', 'Yakınınızda yüzmek için çok yer var mı?', 'Herkesin yüzme öğrenmesi gerektiğini düşünüyor musunuz?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Aile partileri ile arkadaş partileri arasındaki farklar nelerdir?', 'Hangi partiden daha çok keyif alıyorsunuz?'],
    q2: ['Zor zamanlarında yardım ettiğiniz bir arkadaşınızdan bahsedin?', 'Bu iyilik dostluğunuzu nasıl güçlendirdi?', 'Zor zamanlarda arkadaşları desteklemek neden önemlidir?'],
    topic: 'Müzelerin ücretsiz giriş imkanı sunması gerekir.',
    pro: ['Ücretsiz giriş, gelir düzeyine bakılmaksızın herkesin erişilebilirliğini artırır.', 'Daha fazla insanın sanat ve kültürü keşfetmesini teşvik eder.', 'Müzeler her yaştan insanın toplumsal katılımını ve eğitimini teşvik edebilir.'],
    con: ['Ücretsiz giriş, müze faaliyetlerine ayrılan fonun azalmasına yol açabilir.', 'Bu durum aşırı kalabalığa neden olabilir ve ziyaretçilerin deneyimini olumsuz etkileyebilir.', 'Giriş ücretleri olmadan müzelerin kaliteli sergiler düzenlemesi zor olabilir.'],
  },
  {
    name: 'Variant 4 · Akıllı telefonlar',
    q11: ['Günde kaç saat uyuyorsunuz?', 'Her gün uyumak gerekli mi?', 'Çok fazla ev işi yapıyor musunuz?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Bu aktiviteleri yapmanın avantajları nelerdir?', 'Hangi spor dallarını yapmak istiyorsunuz?'],
    q2: ['Arkadaşlarınızla fotoğraf çekildiğiniz bir anı anlatır mısınız?', 'Neden fotoğraf çekildiniz?', 'Fotoğraf çektikten sonra ne yaptınız?'],
    topic: 'Akıllı telefonlar okullarda yasaklanmalı.',
    pro: ['Sınıftaki dikkat dağıtıcı unsurları azaltır, öğrenmeyi iyileştirir.', 'Okul saatleri içerisinde siber zorbalığın önlenmesine yardımcı olur.', 'Öğrencilerin yüz yüze etkileşimlere odaklanmasını teşvik eder.'],
    con: ['Akıllı telefonlar doğru kullanıldığında değerli öğrenme araçları olabilir.', 'Telefonları yasaklamak dikkat dağınıklığının temel nedenlerini ortadan kaldırmayabilir.', 'Ebeveynler güvenlik nedeniyle çocuklarının telefon sahibi olmasını isteyebilirler.'],
  },
  {
    name: 'Variant 5 · Yapay zeka',
    q11: ['Büyüdüğünüz yeri anlatır mısınız?', 'Ülkenizin hangi bölgesini daha yakından tanımak istersiniz?', 'Şimdiye kadar ziyaret ettiğiniz ilginç yer neresi?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Tek başına mı yoksa grup halinde mi çalışmak daha iyidir?', 'Hangi çalışma türlerini tercih ediyorsunuz?'],
    q2: ['Görüşlerinizi önemli ölçüde etkileyen bir kitaptan bahseder misiniz?', 'Bu kitaptan hangi ders çıkardınız?', 'Okuma yoluyla sürekli öğrenmenin büyüme için hayati önemi nedir?'],
    topic: 'Yapay zeka gelecekte yarardan çok zarar getirecek.',
    pro: ['Yapay zekanın insan işlerinin yerini alma ve oranlarını artırma potansiyeli var.', 'Veri gizliliği, gözetim ve algoritmik önyargı konusunda etik endişeler ortaya çıkarmaktadır.', 'Yapay zeka, istenmeyen sonuçlara ve teknoloji üzerindeki kontrolün kaybına yol açabilir.'],
    con: ['Yapay zekanın sağlık, eğitim ve topluma fayda sağlayan diğer alanlarda çok sayıda uygulaması bulunmaktadır.', 'Tekrarlanan görevleri otomatikleştirerek üretkenliği ve verimliliği artırır.', 'Etik kurallar ve düzenlemeler, yapay zekanın geliştirilmesi ve uygulanmasıyla ilişkili riskleri azaltabilir.'],
  },
  {
    name: 'Variant 6 · Gençler ve gönüllü iş',
    q11: ['Gittiğiniz bir konseri anlatır mısınız?', 'Ne sıklıkla konserlere gidersiniz?', 'Canlı müzik mi yoksa kayıtlı müzik mi hoşunuza gider?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Otelde kalmanın avantajları nelerdir?', 'Açık havada ne sıklıkla piknik yaparsınız?'],
    q2: ['Çözdüğünüz zor bir problemi anlatın.', 'Bu sorun sizin hayatınızı nasıl etkiledi?', 'İnsanlar günlük yaşamda hangi sorunlarla karşılaşıyorlar?'],
    topic: 'Tüm gençlerin boş zamanlarında yerel topluma yardım etmek için ücretsiz işlerde çalışmaları zorunlu kılınmalıdır.',
    pro: ['Gençler topluma katkıda bulunmayı öğrenirler.', 'Değerli deneyimler kazanır.', 'Aktif fiziksel egzersiz olabilir.'],
    con: ['Zaten ergenlik çağındaki gençler okul işleriyle meşgul oldukları için gençliğin tadını çıkarmalarına izin verilmelidir.', 'Öğrenmelerini tamamladıklarında önlerinde uzun yıllarca sürecek işleri var.', 'Zorunlu şartlar istenilen etkiyi yaratmıyor.'],
  },
  {
    name: 'Variant 7 · Çevrimiçi gizlilik',
    q11: ['Kısa mesaj göndermeyi sever misiniz?', 'Ne sıklıkla mesaj yazıyorsunuz?', 'Hangisi daha iyidir Telegrafla mı yoksa sms ile mi mesaj göndermek?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Bu aktiviteleri yapmanın heyecan verici tarafı ne olabilir?', 'Bu aktiviteleri yapmayı hiç denediniz mi?'],
    q2: ['Çalıştığınız bir ekipten bahseder misiniz?', 'Bu ekip sizi nasıl etkiledi?', 'İş yerinde ekip çalışmasının ne kadar önemli olduğunu düşünüyorsunuz?'],
    topic: 'Çevrimiçi gizlilik ulusal güvenlikten daha öncelikli olmalıdır.',
    pro: ['Gizlilik korunması gereken temel bir insan hakkıdır.', 'Gözetleme ve veri toplama bireysel özgürlükleri ve medeni hakları ihlal etmektedir.', 'Çevrimiçi gizliliğin korunması hükümetlerin gücü kötüye kullanmasını ve gözetim yapmasını önler.'],
    con: ['Vatandaşların tehdit ve terörizmden korunması için ulusal güvenlik esastır.', 'Suçun önlenmesi ve kamu güvenliğinin sağlanması için gözetim ve veri toplama gerekli araçlardır.', 'Güvenli ve özgür bir toplumun sürdürülebilmesi için gizlilik ve güvenlik önlemlerinin dengelenmesi hayati önem taşır.'],
  },
  {
    name: 'Variant 8 · Benzin fiyatları',
    q11: ['Sinemaya gitmeyi sever misiniz?', 'En sevdiğiniz film yıldızını anlatır mısınız?', 'En son izlediğiniz filmi anlatır mısınız?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Fotoğraf çektirmek portre çizdirmekten nasıl farklıdır?', 'Siz hangisini tercih edersiniz fotoğraf çektirmek mi yoksa portre yaptırmak mı?'],
    q2: ['Kaybolduğunuz bir zamanı anlatın?', 'Kaybolduğunuzda ne yaptınız?', 'İnsanların kentsel alanlarda kaybolmalarının nedenleri nelerdir?'],
    topic: 'Benzin fiyatlarını artırmak büyüyen trafik ve kirlilik sorunlarını çözmenin en iyi yoludur.',
    pro: ['Yüksek benzin fiyatları gereksiz araç yolculuklarını caydırır ve yollardaki araç sayısının azalmasına neden olur.', 'Artan benzin fiyatları karbon emisyonlarının ve kirliliğin azalmasına yol açabilir.', 'Daha yüksek maliyetler alternatif enerji kaynaklarının ve yeşil teknolojilerin geliştirilmesini ve benimsenmesini teşvik edebilir.'],
    con: ['İşe gidip gelmek için arabaya güvenen ve alternatif ulaşım araçlarına gücü yetmeyen düşük gelirli kişileri orantısız bir şekilde etkiliyor.', 'Özellikle toplu taşımanın zayıf olduğu bölgelerde yüksek benzin fiyatları nedeniyle tüm bireyler araç kullanımını azaltmayacaktır.', 'İşletmeler için ulaşım maliyetlerinin artması nedeniyle mal ve hizmet maliyetlerinin artmasına yol açabilir.'],
  },
  {
    name: 'Variant 9 · Uzay araştırmaları',
    q11: ['Yemek yapmayı sever misiniz?', 'Ne sıklıkla yemek yaparsınız?', 'Ülkenizin ünlü yemeklerini anlatır mısınız?'],
    q12: ['Bu fotoğraflarda neler görüyorsunuz?', 'Soğuk havalarda eğlenmek için neler yapılabilir?', 'Sizin için hangi mevsim daha eğlenceli?'],
    q2: ['Bir başarıya ulaştığınız zamanı anlatın.', 'Başarıya ulaşmak için neler yaptınız?', 'Sizce başarılı olmak için ne yapmak lazım?'],
    topic: 'Uzay araştırmaları için yüksek miktarda kaynak israf ediliyor.',
    pro: ['Uzay araştırmalarının maliyeti çok büyük ve bu maliyet dünyada daha iyi harcanabilir.', 'Yoksulluk ve sağlık hizmetleri gibi fon sağlanması gereken daha acil sorunlar da var.', 'Uzay araştırmalarının faydaları anında ve garantili değildir.'],
    con: ['Uzay araştırmaları teknolojik ilerlemeleri ve yenilikleri yönlendirir.', 'İnsanlığa fayda sağlayacak yeni keşiflere ve kaynaklara yol açabilir.', 'Uzayı anlamak, türümüzün gelecekte hayatta kalması için çok önemlidir.'],
  },
];

function presetToTemplate(p) {
  return {
    fields: {
      q111: p.q11[0], q112: p.q11[1], q113: p.q11[2],
      q121: p.q12[0], q122: p.q12[1], q123: p.q12[2],
      q21: p.q2[0], q22: p.q2[1], q23: p.q2[2],
      topic3: p.topic,
      pro3: p.pro.join('\n'),
      con3: p.con.join('\n'),
    },
    images: {},
  };
}
const PRESET_MAP = {};
PRESET_EXAMS.forEach((p) => (PRESET_MAP[p.name] = presetToTemplate(p)));

function loadSavedExamsMap() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_EXAMS_KEY)) || {};
  } catch (err) {
    return {};
  }
}

function getExamByName(name) {
  return loadSavedExamsMap()[name] || PRESET_MAP[name] || null;
}

function persistSavedExamsMap(map) {
  try {
    localStorage.setItem(SAVED_EXAMS_KEY, JSON.stringify(map));
    return true;
  } catch (err) {
    alert("Saqlab bo'lmadi — brauzer xotirasi to'lgan bo'lishi mumkin. Eski imtihonlarni o'chiring yoki JSON fayl sifatida saqlang.");
    return false;
  }
}

function refreshSavedExamsSelect(selectName) {
  const saved = Object.keys(loadSavedExamsMap()).sort((a, b) => a.localeCompare(b, 'uz'));
  el.savedExamsSelect.innerHTML = '<option value="">— Imtihonni tanlang —</option>';

  const presetGroup = document.createElement('optgroup');
  presetGroup.label = 'Tayyor variantlar (PDF)';
  PRESET_EXAMS.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = p.name;
    presetGroup.appendChild(opt);
  });
  el.savedExamsSelect.appendChild(presetGroup);

  if (saved.length) {
    const savedGroup = document.createElement('optgroup');
    savedGroup.label = 'Mening saqlaganlarim';
    saved.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      savedGroup.appendChild(opt);
    });
    el.savedExamsSelect.appendChild(savedGroup);
  }
  if (selectName) el.savedExamsSelect.value = selectName;
}
refreshSavedExamsSelect();

el.saveExamBtn.addEventListener('click', () => {
  const current = el.savedExamsSelect.value;
  const suggestion = current ? `${current} (rasmli)` : '';
  const name = window.prompt("Imtihonni qanday nom bilan saqlaymiz? (masalan: 8-sinf, 1-variant)", suggestion);
  if (name === null) return;
  let trimmed = name.trim();
  if (!trimmed) {
    alert("Nom kiritilmadi — imtihon saqlanmadi.");
    return;
  }
  if (PRESET_MAP[trimmed]) trimmed += ' (rasmli)'; // tayyor variant nomini bosib yubormaslik uchun
  const map = loadSavedExamsMap();
  map[trimmed] = collectTemplateData();
  if (persistSavedExamsMap(map)) {
    refreshSavedExamsSelect(trimmed);
    const original = el.saveExamBtn.textContent;
    el.saveExamBtn.textContent = '✓ Saqlandi';
    setTimeout(() => {
      el.saveExamBtn.textContent = original;
    }, 1500);
  }
});

el.savedExamsSelect.addEventListener('change', () => {
  const name = el.savedExamsSelect.value;
  if (!name) return;
  const exam = getExamByName(name);
  if (exam) applyTemplateData(exam);
});

el.startSavedExamBtn.addEventListener('click', () => {
  const name = el.savedExamsSelect.value;
  if (!name) {
    alert("Avval ro'yxatdan bir imtihonni tanlang.");
    return;
  }
  const exam = getExamByName(name);
  if (!exam) return;
  applyTemplateData(exam);
  enterExamView();
});

el.deleteSavedExamBtn.addEventListener('click', () => {
  const name = el.savedExamsSelect.value;
  if (!name) return;
  if (PRESET_MAP[name] && !loadSavedExamsMap()[name]) {
    alert("Bu tayyor variant — uni o'chirib bo'lmaydi. O'zingiz saqlagan imtihonlarni o'chirish mumkin.");
    return;
  }
  const sure = confirm(`"${name}" nomli saqlangan imtihonni o'chirasizmi?`);
  if (!sure) return;
  const map = loadSavedExamsMap();
  delete map[name];
  persistSavedExamsMap(map);
  refreshSavedExamsSelect();
});

/* ---------------------------------------------------------------------
   Building the step sequence from the form
   --------------------------------------------------------------------- */
function buildSteps(formData) {
  const steps = [];

  // 1-bo'lim / 1-qism — bitta-bitta ko'rsatiladigan 3 savol
  ['q111', 'q112', 'q113'].forEach((name, i) => {
    steps.push({
      id: `1-bolim_1-qism_savol${i + 1}`,
      sectionLabel: "1-bo'lim · 1-qism",
      questionIndexLabel: `${i + 1}-savol / 3`,
      questions: [formData.get(name)],
      images: [],
      prepSec: CONFIG.bolim1_qism1.prepSec,
      speakSec: CONFIG.bolim1_qism1.speakSec,
    });
  });

  // 1-bo'lim / 2-qism — ikkita rasm + 3 savol birga
  steps.push({
    id: '1-bolim_2-qism',
    sectionLabel: "1-bo'lim · 2-qism",
    questionIndexLabel: '3 savol birga',
    questions: [formData.get('q121'), formData.get('q122'), formData.get('q123')],
    images: [state.images.img12a, state.images.img12b].filter(Boolean),
    prepSec: CONFIG.bolim1_qism2.prepSec,
    speakSec: CONFIG.bolim1_qism2.speakSec,
  });

  // 2-bo'lim — rasm + 3 savol birga
  steps.push({
    id: '2-bolim',
    sectionLabel: "2-bo'lim",
    questionIndexLabel: '3 savol birga',
    questions: [formData.get('q21'), formData.get('q22'), formData.get('q23')],
    images: [state.images.img2].filter(Boolean),
    prepSec: CONFIG.bolim2.prepSec,
    speakSec: CONFIG.bolim2.speakSec,
  });

  // 3-bo'lim — mavzu (+ ixtiyoriy lehiga/aleyhiga)
  steps.push({
    id: '3-bolim',
    sectionLabel: "3-bo'lim",
    questionIndexLabel: 'Mavzu bo\u2019yicha bahs',
    questions: [formData.get('topic3')],
    images: [],
    extra: {
      pro: linesToList(formData.get('pro3')),
      con: linesToList(formData.get('con3')),
    },
    prepSec: CONFIG.bolim3.prepSec,
    speakSec: CONFIG.bolim3.speakSec,
  });

  return steps;
}

/* ---------------------------------------------------------------------
   Setup form submit / clear
   --------------------------------------------------------------------- */
function enterExamView() {
  const formData = new FormData(el.setupForm);
  state.steps = buildSteps(formData);
  state.recordings = [];
  state.transcripts = {};
  state.sttError = '';
  state.scoreReport = '';
  state.studentName = '';
  state.paused = false;

  el.setupView.classList.add('hidden');
  el.resultsView.classList.add('hidden');
  el.examView.classList.remove('hidden');
  el.examPrecheck.classList.remove('hidden');
  el.examStage.classList.add('hidden');
  el.studentNameInput.value = '';
  el.precheckError.classList.add('hidden');
  el.pauseBtn.textContent = '⏸ Pauza';
  el.pauseBtn.classList.remove('is-paused');
}

el.setupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  enterExamView();
});

el.clearFormBtn.addEventListener('click', () => {
  el.setupForm.reset();
  state.images = {};
  el.setupForm.querySelectorAll('.image-preview').forEach((n) => (n.innerHTML = ''));
});

/* ---------------------------------------------------------------------
   Audio level meter
   --------------------------------------------------------------------- */
function setupMeter(stream) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new AudioCtx();
    const source = state.audioCtx.createMediaStreamSource(stream);
    state.analyser = state.audioCtx.createAnalyser();
    state.analyser.fftSize = 256;
    source.connect(state.analyser);
  } catch (err) {
    state.analyser = null;
  }
}

function meterTick() {
  if (!state.analyser || !state.meterActive) return;
  const data = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(data);
  const avg = data.reduce((a, b) => a + b, 0) / data.length;
  const pct = Math.min(100, Math.round((avg / 120) * 100));
  el.levelFill.style.width = `${pct}%`;
  state.meterRAF = requestAnimationFrame(meterTick);
}

function startMeter() {
  if (!state.analyser) return;
  el.levelMeter.classList.remove('hidden');
  state.meterActive = true;
  meterTick();
}

function stopMeter() {
  state.meterActive = false;
  if (state.meterRAF) cancelAnimationFrame(state.meterRAF);
  el.levelFill.style.width = '0%';
  el.levelMeter.classList.add('hidden');
}

/* ---------------------------------------------------------------------
   Exam runner
   --------------------------------------------------------------------- */
el.beginExamBtn.addEventListener('click', async () => {
  const name = el.studentNameInput.value.trim();
  if (!name) {
    el.precheckError.textContent = "Iltimos, avval ism va familyangizni kiriting.";
    el.precheckError.classList.remove('hidden');
    el.studentNameInput.focus();
    return;
  }
  el.precheckError.classList.add('hidden');
  state.studentName = name;

  try {
    state.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    el.precheckError.textContent =
      "Mikrofonga ruxsat berilmadi. Brauzer sozlamalaridan mikrofonga ruxsat bering va qaytadan urinib ko'ring. " +
      "Agar sahifani to'g'ridan-to'g'ri fayl sifatida ochgan bo'lsangiz (file://), uni lokal server orqali oching.";
    el.precheckError.classList.remove('hidden');
    return;
  }

  setupMeter(state.mediaStream);
  state.examInProgress = true;
  el.examPrecheck.classList.add('hidden');
  el.examStage.classList.remove('hidden');
  beginPhase(0, 'prep');
});

function renderStepContent(step) {
  el.examSectionLabel.textContent = step.sectionLabel;
  el.examQuestionIndex.textContent = step.questionIndexLabel || '';

  el.examImageWrap.innerHTML = '';
  if (step.images && step.images.length) {
    el.examImageWrap.classList.remove('hidden');
    el.examImageWrap.classList.toggle('two-up', step.images.length > 1);
    step.images.forEach((src, i) => {
      const img = document.createElement('img');
      img.src = src;
      img.alt = `Savol uchun rasm ${i + 1}`;
      el.examImageWrap.appendChild(img);
    });
  } else {
    el.examImageWrap.classList.add('hidden');
  }

  el.examQuestions.innerHTML = '';
  if (step.questions.length === 1) {
    const p = document.createElement('p');
    p.className = 'q-line';
    p.textContent = step.questions[0];
    el.examQuestions.appendChild(p);
  } else {
    step.questions.forEach((q, i) => {
      const p = document.createElement('p');
      p.className = 'q-line';
      const num = document.createElement('span');
      num.className = 'q-num';
      num.textContent = `${i + 1}.`;
      p.appendChild(num);
      p.appendChild(document.createTextNode(q));
      el.examQuestions.appendChild(p);
    });
  }

  if (step.extra && (step.extra.pro.length || step.extra.con.length)) {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.gap = '32px';
    wrap.style.marginTop = '18px';
    wrap.style.textAlign = 'left';
    wrap.style.fontSize = '15px';
    if (step.extra.pro.length) {
      const col = document.createElement('div');
      col.innerHTML =
        '<strong style="color:#1D5C63">Lehiga</strong><ul style="margin:8px 0 0;padding-left:18px;">' +
        step.extra.pro.map((x) => `<li>${escapeHtml(x)}</li>`).join('') +
        '</ul>';
      wrap.appendChild(col);
    }
    if (step.extra.con.length) {
      const col = document.createElement('div');
      col.innerHTML =
        '<strong style="color:#B23A2E">Aleyhiga</strong><ul style="margin:8px 0 0;padding-left:18px;">' +
        step.extra.con.map((x) => `<li>${escapeHtml(x)}</li>`).join('') +
        '</ul>';
      wrap.appendChild(col);
    }
    el.examQuestions.appendChild(wrap);
  }
}

function updateRing(remaining, total) {
  const offset = RING_CIRCUMFERENCE * (1 - remaining / total);
  el.ringProgress.style.strokeDashoffset = String(offset);
  el.timerSeconds.textContent = String(remaining);
}

function startRecording() {
  state.currentChunks = [];
  state.mediaRecorder = new MediaRecorder(state.mediaStream);
  state.mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) state.currentChunks.push(e.data);
  };
  state.mediaRecorder.start();
}

function stopRecordingAndContinue(step, next) {
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.onstop = () => {
      const blob = new Blob(state.currentChunks, { type: 'audio/webm' });
      const safeName = sanitizeFileName(state.studentName);
      state.recordings.push({
        id: `${safeName}_${step.id}`,
        label: `${step.sectionLabel}${step.questionIndexLabel ? ' — ' + step.questionIndexLabel : ''}`,
        blob,
      });
      next();
    };
    state.mediaRecorder.stop();
  } else {
    next();
  }
}

/* ---------------------------------------------------------------------
   Ovozni matnga aylantirish (Web Speech API) + AI orqali baholash (75 ball)
   --------------------------------------------------------------------- */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const API_KEY_STORAGE = 'konusma_api_key';
if (!SpeechRec) el.sttNote.classList.remove('hidden');

function beginSttSession(stepId) {
  state.sttSession = { id: stepId, text: '' };
}

function runRecognizer() {
  if (!SpeechRec || !state.sttSession) return;
  const session = state.sttSession;
  const r = new SpeechRec();
  r.lang = CONFIG.speechLang;
  r.continuous = true;
  r.interimResults = false;
  r.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) session.text += e.results[i][0].transcript + ' ';
    }
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'network') {
      state.recWanted = false;
      state.sttError = e.error;
    }
  };
  r.onend = () => {
    // Chrome sukunatdan keyin o'zi to'xtab qoladi — gapirish davom etayotgan bo'lsa qayta yoqamiz
    if (state.recWanted && !state.paused && state.recognition === r) {
      try { r.start(); } catch (err) { /* e'tiborsiz */ }
    }
  };
  state.recognition = r;
  state.recWanted = true;
  try { r.start(); } catch (err) { /* e'tiborsiz */ }
}

function stopRecognition() {
  return new Promise((resolve) => {
    state.recWanted = false;
    const r = state.recognition;
    if (!r) { resolve(); return; }
    state.recognition = null;
    let finished = false;
    const fin = () => { if (!finished) { finished = true; resolve(); } };
    r.onend = fin;
    setTimeout(fin, 1200);
    try { r.stop(); } catch (err) { fin(); }
  });
}

function buildScoringSections() {
  return state.steps.map((step) => ({
    id: step.id,
    label: `${step.sectionLabel}${step.questionIndexLabel ? ' — ' + step.questionIndexLabel : ''}`,
    questions: step.questions,
    transcript: state.transcripts[step.id] || '',
  }));
}

function fatalError(msg) {
  const e = new Error(msg);
  e.fatal = true;
  return e;
}

async function requestScoring(sections) {
  // 1) Server orqali (Railway): API kalit serverda yashirin turadi
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    try {
      const r = await fetch('/api/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sections }),
      });
      if (r.ok) return (await r.json()).text;
      if (r.status === 429) throw fatalError("So'rovlar juda ko'p. Birozdan keyin qayta urinib ko'ring.");
      if (r.status === 502) throw fatalError("Baholash xizmati javob bermadi. Birozdan keyin qayta urinib ko'ring.");
      // 404/405/501 — serverda baholash yo'q, to'g'ridan-to'g'ri rejimga o'tamiz
    } catch (err) {
      if (err.fatal) throw err;
    }
  }

  // 2) To'g'ridan-to'g'ri (mustaqil versiya): foydalanuvchining o'z API kaliti bilan
  const key = localStorage.getItem(API_KEY_STORAGE);
  if (!key) {
    const e = new Error('need_key');
    e.code = 'need_key';
    throw e;
  }
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: CONFIG.scoringModel,
        max_tokens: 3000,
        system: KONUSMA_SCORING_PROMPT,
        messages: [{ role: 'user', content: JSON.stringify({ sections }) }],
      }),
    });
  } catch (err) {
    throw fatalError("Internetga ulanib bo'lmadi. Ulanishni tekshirib, qayta urinib ko'ring.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) {
      localStorage.removeItem(API_KEY_STORAGE);
      const e = new Error('need_key');
      e.code = 'need_key';
      e.badKey = true;
      throw e;
    }
    throw fatalError((data.error && data.error.message) || 'Baholashda xatolik yuz berdi.');
  }
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

function parseScoringText(text) {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw fatalError("Baholash natijasini o'qib bo'lmadi. Qayta urinib ko'ring.");
  try {
    return JSON.parse(text.slice(s, e + 1));
  } catch (err) {
    throw fatalError("Baholash natijasini o'qib bo'lmadi. Qayta urinib ko'ring.");
  }
}

function clamp10(n) {
  n = Number(n);
  if (!isFinite(n)) return 0;
  return Math.max(0, Math.min(10, n));
}

function computeScore(sections, ai) {
  const byId = {};
  (ai.sections || []).forEach((x) => { byId[x.id] = x; });
  const rows = sections.map((sec) => {
    const x = byId[sec.id] || {};
    const empty = !sec.transcript.trim();
    return {
      label: sec.label,
      transcript: sec.transcript,
      kelime: empty ? 0 : clamp10(x.kelime),
      ek: empty ? 0 : clamp10(x.ek),
      cevap: empty ? 0 : clamp10(x.cevap),
      izoh: empty ? "Ovoz matnga aylanmadi yoki javob berilmadi." : String(x.izoh || ''),
      xatolar: empty ? [] : (Array.isArray(x.xatolar) ? x.xatolar.slice(0, 3).map(String) : []),
    };
  });
  const part = (k) => Math.round(((rows.reduce((a, r) => a + r[k], 0) / rows.length) / 10) * 25 * 10) / 10;
  const kelime = part('kelime');
  const ek = part('ek');
  const cevap = part('cevap');
  const total = Math.round((kelime + ek + cevap) * 10) / 10;
  return { rows, kelime, ek, cevap, total, umumiy: String(ai.umumiy_izoh || '') };
}

function fmt(n) {
  return String(n).replace('.', ',');
}

function buildScoreReport(res) {
  const lines = [
    `Talaba: ${state.studentName}`,
    `Umumiy ball: ${fmt(res.total)} / 75`,
    `So'zlarni to'g'ri qo'llash: ${fmt(res.kelime)} / 25`,
    `Qo'shimchalarni to'g'ri qo'llash: ${fmt(res.ek)} / 25`,
    `Savolga aniq javob berish: ${fmt(res.cevap)} / 25`,
    '',
    res.umumiy,
    '',
  ];
  res.rows.forEach((r) => {
    lines.push(`== ${r.label} == (so'z ${r.kelime}/10, qo'shimcha ${r.ek}/10, javob ${r.cevap}/10)`);
    lines.push(`Matn: ${r.transcript || '—'}`);
    if (r.izoh) lines.push(`Izoh: ${r.izoh}`);
    r.xatolar.forEach((x) => lines.push(`  xato: ${x}`));
    lines.push('');
  });
  return lines.join('\n');
}

function renderScoreLoading() {
  el.scoreBox.innerHTML = '<p class="score-status">Javoblar baholanmoqda… (bir necha soniya)</p>';
}

function renderScoreProblem(message, withRetry) {
  el.scoreBox.innerHTML =
    `<p class="score-error">${escapeHtml(message)}</p>` +
    (withRetry ? '<button type="button" class="btn-ghost" id="retryScoreBtn">Qayta baholash</button>' : '');
  const b = document.getElementById('retryScoreBtn');
  if (b) b.addEventListener('click', runScoring);
}

function renderNeedKey(badKey) {
  el.scoreBox.innerHTML =
    (badKey ? '<p class="score-error">API kalit noto\u2018g\u2018ri yoki eskirgan. Qaytadan kiriting.</p>' : '') +
    '<p class="score-status">Avtomatik baholash uchun Anthropic API kaliti kerak (sk-ant-… bilan boshlanadi).</p>' +
    '<div class="score-key-row"><input type="password" id="apiKeyInput" placeholder="sk-ant-..." autocomplete="off">' +
    '<button type="button" class="btn-primary-sm" id="saveKeyBtn">Saqlash va baholash</button></div>' +
    '<p class="score-hint">Kalit faqat shu brauzerda saqlanadi va faqat baholash uchun Anthropic\u2019ga yuboriladi. Railway\u2019dagi versiyada kalit serverda turadi va buni kiritish shart emas.</p>';
  document.getElementById('saveKeyBtn').addEventListener('click', () => {
    const v = document.getElementById('apiKeyInput').value.trim();
    if (!v) return;
    localStorage.setItem(API_KEY_STORAGE, v);
    runScoring();
  });
}

function renderScoreResult(res) {
  const rowsHtml = res.rows.map((r) => {
    const errs = r.xatolar.map((x) => `<p class="err">${escapeHtml(x)}</p>`).join('');
    const tr = r.transcript
      ? `<details><summary>Aytilgan matn</summary><p>${escapeHtml(r.transcript)}</p></details>`
      : '';
    return `<tr>
      <td><strong>${escapeHtml(r.label)}</strong><div class="score-detail">${escapeHtml(r.izoh)}${errs}${tr}</div></td>
      <td class="num">${r.kelime}/10</td><td class="num">${r.ek}/10</td><td class="num">${r.cevap}/10</td>
    </tr>`;
  }).join('');

  el.scoreBox.innerHTML = `
    <div class="score-total"><span class="big">${fmt(res.total)}</span><span class="of">/ 75 ball</span></div>
    <div class="score-criteria">
      <div class="criterion"><div class="c-name">So\u2018zlarni to\u2018g\u2018ri qo\u2018llash</div><div class="c-val">${fmt(res.kelime)}<small> / 25</small></div></div>
      <div class="criterion"><div class="c-name">Qo\u2018shimchalarni to\u2018g\u2018ri qo\u2018llash</div><div class="c-val">${fmt(res.ek)}<small> / 25</small></div></div>
      <div class="criterion"><div class="c-name">Savolga aniq javob berish</div><div class="c-val">${fmt(res.cevap)}<small> / 25</small></div></div>
    </div>
    ${res.umumiy ? `<p class="score-summary">${escapeHtml(res.umumiy)}</p>` : ''}
    <table class="score-table">
      <thead><tr><th>Bo\u2018lim</th><th>So\u2018z</th><th>Qo\u2018shimcha</th><th>Javob</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <p class="score-disclaimer">Bu ball sun\u2019iy intellekt tomonidan ovozning matnga aylantirilgan ko\u2018rinishiga qarab chiqarilgan taxminiy baho. Ovozni matnga aylantirish ba\u2019zan grammatik xatolarni o\u2018zi to\u2018g\u2018rilab yuboradi, shuning uchun rasmiy natija o\u2018rnida emas, mashq uchun yo\u2018l-yo\u2018riq sifatida qarang.</p>`;
}

async function runScoring() {
  const sections = buildScoringSections();
  if (!sections.some((s) => s.transcript.trim())) {
    let why = "Hech qaysi javob matnga aylanmadi, shuning uchun baholab bo'lmaydi. ";
    if (!SpeechRec) why += "Brauzer ovozni matnga aylantirishni qo'llamaydi — Chrome yoki Edge'dan foydalaning.";
    else if (state.sttError === 'not-allowed' || state.sttError === 'service-not-allowed') why += "Brauzer nutqni aniqlashga ruxsat bermadi. Sahifani https yoki localhost orqali oching.";
    else if (state.sttError === 'network') why += "Nutqni aniqlash uchun internet kerak (Chrome ovozni Google serveriga yuboradi).";
    else why += "Mikrofon yaqinroq bo'lsin va aniq, balandroq gapiring.";
    renderScoreProblem(why, false);
    return;
  }
  renderScoreLoading();
  try {
    const text = await requestScoring(sections);
    const result = computeScore(sections, parseScoringText(text));
    state.scoreReport = buildScoreReport(result);
    renderScoreResult(result);
  } catch (err) {
    if (err.code === 'need_key') renderNeedKey(err.badKey);
    else renderScoreProblem(err.message || 'Baholashda xatolik yuz berdi.', true);
  }
}

function beginPhase(stepIndex, phase) {
  const step = state.steps[stepIndex];
  renderStepContent(step);
  state.active = { stepIndex, phase, step };

  if (phase === 'prep') {
    el.timerPhase.textContent = 'Tayyorgarlik';
    el.ringProgress.classList.remove('speaking');
    el.recDot.classList.add('hidden');
    stopMeter();
    state.remaining = step.prepSec;
    state.total = step.prepSec;
  } else {
    el.timerPhase.textContent = 'Gapirish';
    el.ringProgress.classList.add('speaking');
    el.recDot.classList.remove('hidden');
    startRecording();
    startMeter();
    beginSttSession(step.id);
    runRecognizer();
    state.remaining = step.speakSec;
    state.total = step.speakSec;
  }

  updateRing(state.remaining, state.total);
  restartTicking();
}

function restartTicking() {
  clearInterval(state.countdownTimer);
  state.countdownTimer = setInterval(() => {
    state.remaining -= 1;
    if (state.remaining <= 0) {
      clearInterval(state.countdownTimer);
      updateRing(0, state.total);
      onPhaseDone();
    } else {
      updateRing(state.remaining, state.total);
    }
  }, 1000);
}

function onPhaseDone() {
  const { stepIndex, phase, step } = state.active;
  if (phase === 'prep') {
    beginPhase(stepIndex, 'speak');
  } else {
    stopMeter();
    let pending = 2;
    const join = () => {
      pending -= 1;
      if (pending > 0) return;
      const nextIndex = stepIndex + 1;
      if (nextIndex >= state.steps.length) {
        finalizeExam();
      } else {
        beginPhase(nextIndex, 'prep');
      }
    };
    stopRecordingAndContinue(step, join);
    stopRecognition().then(() => {
      state.transcripts[step.id] = state.sttSession ? state.sttSession.text.trim() : '';
      join();
    });
  }
}

/* ---------------------------------------------------------------------
   Pauza / davom ettirish
   --------------------------------------------------------------------- */
el.pauseBtn.addEventListener('click', () => {
  if (!state.active) return;

  if (!state.paused) {
    // PAUZA
    state.paused = true;
    clearInterval(state.countdownTimer);
    if (state.active.phase === 'speak') {
      if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
        state.mediaRecorder.pause();
      }
      stopMeter();
      stopRecognition();
    }
    el.pauseBtn.textContent = '▶ Davom ettirish';
    el.pauseBtn.classList.add('is-paused');
  } else {
    // DAVOM ETTIRISH
    state.paused = false;
    if (state.active.phase === 'speak') {
      if (state.mediaRecorder && state.mediaRecorder.state === 'paused') {
        state.mediaRecorder.resume();
      }
      startMeter();
      runRecognizer();
    }
    restartTicking();
    el.pauseBtn.textContent = '⏸ Pauza';
    el.pauseBtn.classList.remove('is-paused');
  }
});

function stopEverythingImmediately() {
  clearInterval(state.countdownTimer);
  stopMeter();
  stopRecognition();
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.onstop = null;
    state.mediaRecorder.stop();
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
  }
  state.analyser = null;
  state.examInProgress = false;
}

el.cancelExamBtn.addEventListener('click', () => {
  const sure = confirm(
    "Imtihonni bekor qilib, 0-dan qaytadan boshlaysizmi? Hozirgacha yozilgan javoblar saqlanmaydi."
  );
  if (!sure) return;

  stopEverythingImmediately();
  state.recordings = [];
  state.active = null;
  state.paused = false;

  el.pauseBtn.textContent = '⏸ Pauza';
  el.pauseBtn.classList.remove('is-paused');
  el.examStage.classList.add('hidden');
  el.studentNameInput.value = '';
  el.precheckError.classList.add('hidden');
  el.examPrecheck.classList.remove('hidden');
});

function finalizeExam() {
  state.examInProgress = false;
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
  }
  state.analyser = null;
  el.examView.classList.add('hidden');
  el.resultsView.classList.remove('hidden');
  renderResults();
  runScoring();
}

/* ---------------------------------------------------------------------
   Results
   --------------------------------------------------------------------- */
function renderResults() {
  const dateStr = new Date().toLocaleDateString('uz-UZ');
  el.resultsStudentLine.textContent = `Talaba: ${state.studentName} · Sana: ${dateStr}`;

  el.recordingsList.innerHTML = '';
  state.recordings.forEach((rec) => {
    const url = URL.createObjectURL(rec.blob);
    const row = document.createElement('div');
    row.className = 'recording-row';
    row.innerHTML = `
      <span class="r-label">${escapeHtml(rec.label)}</span>
      <audio controls src="${url}"></audio>
      <a class="dl" href="${url}" download="${rec.id}.webm">Yuklab olish</a>
    `;
    el.recordingsList.appendChild(row);
  });
}

el.downloadAllBtn.addEventListener('click', async () => {
  if (!state.recordings.length) return;
  const zip = new JSZip();
  state.recordings.forEach((rec) => zip.file(`${rec.id}.webm`, rec.blob));
  if (state.scoreReport) zip.file('baholash.txt', state.scoreReport);
  const content = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(content);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFileName(state.studentName)}_nutq-imtihoni.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

el.newExamBtn.addEventListener('click', () => {
  state.recordings = [];
  el.resultsView.classList.add('hidden');
  el.setupView.classList.remove('hidden');
});
