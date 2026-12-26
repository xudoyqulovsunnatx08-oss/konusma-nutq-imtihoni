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
CONFIG.autoScore = false;                  // true bo'lsa imtihon tugashi bilan baholash o'zi boshlanadi; false bo'lsa tugma bosiladi
CONFIG.geminiModel = 'gemini-3.8-flash';      // Gemini kaliti kiritilganda (mustaqil versiya)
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
  serverNoKey: false,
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
function compressImageFile(file, maxDim = 1100, quality = 0.78) {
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
  /* ---- Qo'shimcha 25 ta variant (10-34): PDF namunalari uslubida, rasmlarni o'zingiz qo'shasiz (RASMLAR.md ga qarang) ---- */
  {"name": "Variant 10 · Beden eğitimi", "q11": ["Düzenli olarak spor yapar mısınız?", "Sabahları genellikle neler yaparsınız?", "Sağlıklı beslenmeye dikkat ediyor musunuz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Spor salonunda spor yapmak ile parkta spor yapmak arasındaki farklar nelerdir?", "Siz hangisini tercih edersiniz, neden?"], "q2": ["Sağlığınız için edindiğiniz iyi bir alışkanlığı anlatın.", "Bu alışkanlık günlük hayatınızı nasıl değiştirdi?", "İnsanlar sağlıklı yaşam alışkanlıklarını sürdürmekte neden zorlanır?"], "topic": "Okullarda beden eğitimi dersi zorunlu olmalıdır.", "pro": ["Öğrencilerin fiziksel sağlığını korur ve hareketli yaşam alışkanlığı kazandırır.", "Takım çalışması ve disiplin gibi sosyal becerileri geliştirir.", "Derslerin yarattığı stresi azaltır ve konsantrasyonu artırır."], "con": ["Her öğrenci spor yapmaktan hoşlanmaz, zorunluluk isteksizlik yaratabilir.", "Okulların spor salonu ve ekipman imkânları her yerde yeterli değildir.", "Ders programı zaten yoğundur, bu zaman diğer derslere ayrılabilir."]},
  {"name": "Variant 11 · Uzaktan çalışma", "q11": ["Evde mi yoksa dışarıda mı çalışmayı tercih edersiniz?", "Günlük işlerinizi nasıl planlarsınız?", "Çalışırken ya da ders çalışırken müzik dinler misiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Evden çalışmanın ofiste çalışmaya göre avantajları nelerdir?", "Siz hangi ortamda daha verimli çalışıyorsunuz?"], "q2": ["Çevrimiçi bir toplantıya ya da derse katıldığınız bir zamanı anlatın.", "Bu deneyim size neler kazandırdı?", "İnternet üzerinden iletişim yüz yüze iletişimin yerini tutabilir mi?"], "topic": "Uzaktan çalışma ofiste çalışmaktan daha iyidir.", "pro": ["İş yerine gidip gelme zamanından ve masrafından tasarruf sağlar.", "Esnek çalışma saatleri sunarak iş ve özel hayat dengesini iyileştirir.", "Şirketlerin ofis kirası gibi giderlerini azaltır."], "con": ["Çalışanlar arasındaki yüz yüze iletişim ve ekip ruhu zayıflayabilir.", "Evdeki dikkat dağıtıcı unsurlar verimliliği düşürebilir.", "İş ve özel hayat arasındaki sınır belirsizleşebilir."]},
  {"name": "Variant 12 · Ücretsiz üniversite", "q11": ["Okul yıllarınızdan en çok neyi hatırlıyorsunuz?", "En sevdiğiniz ders hangisiydi?", "Ders çalışırken nelere dikkat edersiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Yüz yüze eğitimin çevrimiçi eğitime göre avantajları nelerdir?", "Siz hangi eğitim şeklini tercih edersiniz?"], "q2": ["Katıldığınız bir mezuniyet törenini ya da benzer bir kutlamayı anlatın.", "O gün neler hissettiniz?", "Eğitim insanlar için neden bu kadar önemlidir?"], "topic": "Üniversite eğitimi herkes için ücretsiz olmalıdır.", "pro": ["Maddi imkânı olmayan başarılı öğrencilerin de okuyabilmesini sağlar.", "Toplumun eğitim seviyesini yükselterek ülkenin kalkınmasına katkıda bulunur.", "Öğrencilerin borçla mezun olmasını önler."], "con": ["Eğitimin maliyeti devlet bütçesine büyük bir yük getirir.", "Üniversitelerin kalabalıklaşması eğitim kalitesini düşürebilir.", "Ücretsiz olan şeyin değeri azalır, öğrenciler derslere yeterince önem vermeyebilir."]},
  {"name": "Variant 13 · Sosyal medya", "q11": ["Sosyal medyayı günde kaç saat kullanıyorsunuz?", "En çok hangi uygulamayı kullanıyorsunuz?", "Arkadaşlarınızla genellikle nasıl iletişim kurarsınız?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Telefonla vakit geçirmek ile yüz yüze sohbet etmek arasındaki farklar nelerdir?", "Arkadaşlarınızla buluştuğunuzda telefonunuzu ne sıklıkla kullanırsınız?"], "q2": ["Uzakta yaşayan bir arkadaşınızla ya da akrabanızla iletişim kurduğunuz bir zamanı anlatın.", "Bu iletişim ilişkinizi nasıl etkiledi?", "Teknoloji insanların ilişkilerini güçlendiriyor mu, zayıflatıyor mu?"], "topic": "Sosyal medya insanları birbirine yaklaştırıyor.", "pro": ["Uzakta yaşayan aile ve arkadaşlarla anında iletişim kurmayı sağlar.", "Ortak ilgi alanlarına sahip insanların bir araya gelmesine yardımcı olur.", "Önemli haberlerin ve bilgilerin hızla yayılmasını sağlar."], "con": ["İnsanlar sanal dünyada vakit geçirdikçe yüz yüze ilişkiler azalabilir.", "Yanlış bilgi ve nefret söylemi hızla yayılabilir.", "Başkalarının hayatıyla kendini kıyaslamak mutsuzluğa yol açabilir."]},
  {"name": "Variant 14 · Elektrikli arabalar", "q11": ["Arabaya binmeyi sever misiniz?", "Şehir içinde genellikle hangi ulaşım aracını kullanıyorsunuz?", "Hiç uzun bir yolculuk yaptınız mı?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Bisiklet kullanmanın araba kullanmaya göre avantajları nelerdir?", "Sizce şehrinizde ulaşım yeterince kolay mı?"], "q2": ["Yeni bir teknolojik ürün kullanmaya başladığınız bir zamanı anlatın.", "Bu ürün günlük hayatınızı nasıl değiştirdi?", "İnsanlar yeni teknolojilere uyum sağlamakta neden zorlanır?"], "topic": "Elektrikli arabalar benzinli arabaların yerini almalıdır.", "pro": ["Egzoz gazı çıkarmadıkları için hava kirliliğini azaltırlar.", "Uzun vadede yakıt ve bakım masrafları daha düşüktür.", "Sessiz çalıştıkları için şehirlerdeki gürültü kirliliğini azaltırlar."], "con": ["Satın alma fiyatları hâlâ birçok insan için çok yüksektir.", "Şarj istasyonları her bölgede yeterli sayıda değildir.", "Bataryaların üretimi ve geri dönüşümü çevreye zarar verebilir."]},
  {"name": "Variant 15 · Şehirde özel araç yasağı", "q11": ["Yürüyüş yapmayı sever misiniz?", "Yaşadığınız şehirde trafik nasıl?", "İşe ya da okula nasıl gidiyorsunuz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Araçsız bir şehir merkezinde yaşamanın avantajları nelerdir?", "Siz böyle bir yerde vakit geçirmeyi sever misiniz?"], "q2": ["Trafikte çok zaman kaybettiğiniz bir günü anlatın.", "O gün neler hissettiniz ve ne yaptınız?", "Şehirlerde trafik sorununu azaltmak için neler yapılabilir?"], "topic": "Şehir merkezlerinde özel araç kullanımı yasaklanmalıdır.", "pro": ["Trafik sıkışıklığı ve hava kirliliği önemli ölçüde azalır.", "Yayalar ve bisikletliler için daha güvenli ve huzurlu bir şehir ortamı oluşur.", "İnsanlar toplu taşımaya ve yürümeye yönelerek daha hareketli yaşar."], "con": ["Engelli, yaşlı ve hasta kişiler için ulaşım zorlaşabilir.", "Merkezdeki dükkânlar ve iş yerleri müşteri kaybedebilir.", "Toplu taşıma yeterince güçlü değilse insanlar mağdur olur."]},
  {"name": "Variant 16 · Fast food reklamları", "q11": ["En sevdiğiniz yemek hangisi?", "Ne sıklıkla dışarıda yemek yersiniz?", "Evde mi yoksa restoranda mı yemek yemeyi tercih edersiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Evde hazırlanan yemeklerle hazır yiyeceklerin farkları nelerdir?", "Hangisini daha sık yersiniz?"], "q2": ["Ailenizle birlikte yemek yaptığınız unutulmaz bir günü anlatın.", "O günü özel yapan neydi?", "Aile üyeleri için birlikte yemek yemek neden önemlidir?"], "topic": "Fast food reklamları yasaklanmalıdır.", "pro": ["Çocukları ve gençleri sağlıksız beslenmeye teşvik etmelerini önler.", "Obezite ve diyabet gibi sağlık sorunlarının azalmasına yardımcı olabilir.", "İnsanların reklamlara göre değil, ihtiyaçlarına göre yemek seçmesini sağlar."], "con": ["Şirketlerin ticaret ve ifade özgürlüğünü kısıtlar.", "Reklam yasağı tek başına insanların beslenme alışkanlığını değiştirmez.", "Sektörde çalışan insanların işlerini ve gelirlerini olumsuz etkileyebilir."]},
  {"name": "Variant 17 · Ödev", "q11": ["Okuldayken ödev yapmayı sever miydiniz?", "Ders çalışmak için günde kaç saat ayırırsınız?", "En çok zorlandığınız ders hangisiydi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Çocukların ödev yapmasının ve oyun oynamasının faydaları nelerdir?", "Sizce çocuklar için hangisi daha önemlidir?"], "q2": ["Hayatınızı etkileyen bir öğretmeninizi anlatın.", "Bu öğretmen size neler öğretti?", "İyi bir öğretmenin en önemli özellikleri nelerdir?"], "topic": "Çocukların ödev yapması zorunlu olmamalıdır.", "pro": ["Çocuklara dinlenme, oyun oynama ve hobilerine zaman ayırma imkânı verir.", "Aşırı ödev yükünün yarattığı stresi ve yorgunluğu azaltır.", "Aileyle geçirilen zamanı artırarak aile bağlarını güçlendirir."], "con": ["Ödevler öğrenilen bilgilerin tekrar edilmesini ve pekişmesini sağlar.", "Çocuklara sorumluluk ve düzenli çalışma alışkanlığı kazandırır.", "Öğretmenler öğrencilerin hangi konuları anlamadığını ödevlerden görebilir."]},
  {"name": "Variant 18 · Turizm", "q11": ["Yeni yerler görmeyi sever misiniz?", "Tatilde genellikle neler yaparsınız?", "Daha önce gitmediğiniz hangi şehri ya da ülkeyi görmek istersiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Kalabalık turistik yerlerle sakin köy tatilleri arasındaki farklar nelerdir?", "Siz hangi tür tatili tercih edersiniz?"], "q2": ["Yaptığınız en unutulmaz yolculuğu anlatın.", "Bu yolculuk size neler kattı?", "Seyahat etmek insanlara neden faydalıdır?"], "topic": "Turizm bir ülke için en önemli gelir kaynağı olmalıdır.", "pro": ["Birçok insana iş imkânı yaratır ve yerel ekonomiyi canlandırır.", "Ülkenin tarihî ve kültürel mirasını tanıtır.", "Yabancı para girişini artırarak ekonomiyi güçlendirir."], "con": ["Doğal alanlara ve tarihî yapılara zarar verebilir.", "Sezonluk olduğu için gelir istikrarlı değildir.", "Yerel halk için yaşam maliyetini ve kalabalığı artırabilir."]},
  {"name": "Variant 19 · Hayvanat bahçeleri", "q11": ["Evcil hayvanınız var mı?", "En sevdiğiniz hayvan hangisi?", "Hiç hayvanat bahçesine gittiniz mi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Hayvanları hayvanat bahçesinde görmek ile doğada görmek arasındaki farklar nelerdir?", "Siz hangisini tercih edersiniz?"], "q2": ["Bir hayvana yardım ettiğiniz bir zamanı anlatın.", "Bu deneyim sizi nasıl etkiledi?", "İnsanların hayvanlara karşı sorumlulukları nelerdir?"], "topic": "Hayvanat bahçeleri kapatılmalıdır.", "pro": ["Hayvanlar doğal yaşam alanlarından koparılıp dar alanlarda yaşamaya zorlanır.", "Kapalı ortamlar hayvanların ruh sağlığını olumsuz etkileyebilir.", "Hayvanlar eğlence amacıyla sergilenmemelidir."], "con": ["Nesli tükenmekte olan türlerin korunmasına ve üretilmesine yardımcı olurlar.", "İnsanlara, özellikle çocuklara hayvanlar hakkında eğitim verirler.", "Hayvanlar üzerinde yapılan bilimsel araştırmalara katkı sağlarlar."]},
  {"name": "Variant 20 · Okul üniforması", "q11": ["Giyinirken nelere dikkat edersiniz?", "Alışverişe ne sıklıkla çıkarsınız?", "En sevdiğiniz kıyafet hangisi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Üniforma giymenin serbest kıyafet giymeye göre avantajları nelerdir?", "Siz okulda ya da iş yerinde hangisini giymek istersiniz?"], "q2": ["Özel bir gün için kıyafet seçtiğiniz bir zamanı anlatın.", "Kıyafetiniz o günkü hislerinizi nasıl etkiledi?", "İnsanlar neden giyimlerine bu kadar önem verir?"], "topic": "Okullarda okul üniforması zorunlu olmalıdır.", "pro": ["Öğrenciler arasındaki sosyal ve ekonomik farkların görünmesini önler.", "Okula aidiyet duygusunu ve disiplini artırır.", "Her sabah ne giyeceğine karar verme zahmetini ve ailelerin giyim masraflarını azaltır."], "con": ["Öğrencilerin kendilerini ifade etme ve kişisel tarzlarını gösterme özgürlüğünü kısıtlar.", "Üniforma almak bazı aileler için ek bir maliyet oluşturabilir.", "Disiplin ve başarı kıyafetle değil, eğitim kalitesiyle ilgilidir."]},
  {"name": "Variant 21 · Online alışveriş", "q11": ["Alışveriş yapmayı sever misiniz?", "Genellikle neleri internetten alırsınız?", "Alışveriş yaparken fiyata mı yoksa kaliteye mi dikkat edersiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Mağazadan alışveriş yapmak ile internetten alışveriş yapmak arasındaki farklar nelerdir?", "Siz hangisini daha çok tercih ediyorsunuz?"], "q2": ["İnternetten sipariş verdiğiniz ve beklediğinizden farklı bir ürün aldığınız bir zamanı anlatın.", "Bu durumda ne yaptınız?", "İnsanlar neden gereğinden fazla alışveriş yapar?"], "topic": "Online alışveriş mağazadan alışverişin yerini alacaktır.", "pro": ["İstediğiniz ürünü evinizden, her saat sipariş edebilme rahatlığı sunar.", "Fiyatları ve ürün yorumlarını kolayca karşılaştırma imkânı verir.", "Zaman ve ulaşım masrafından tasarruf sağlar."], "con": ["Ürünü görmeden ve denemeden satın almak yanlış seçimlere yol açabilir.", "Küçük yerel esnafın işini kaybetmesine neden olabilir.", "Kişisel ve ödeme bilgilerinin güvenliği konusunda riskler vardır."]},
  {"name": "Variant 22 · Yurt dışında dil eğitimi", "q11": ["Hangi yabancı dilleri biliyorsunuz?", "Yabancı dil öğrenmek için neler yapıyorsunuz?", "Hiç yurt dışına çıktınız mı?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Yabancı dili sınıfta öğrenmek ile o ülkede yaşayarak öğrenmek arasındaki farklar nelerdir?", "Siz hangi yöntemle daha iyi öğreniyorsunuz?"], "q2": ["Farklı bir kültürden biriyle tanıştığınız bir zamanı anlatın.", "Ondan neler öğrendiniz?", "Farklı kültürleri tanımak neden önemlidir?"], "topic": "Bir yabancı dili öğrenmek için o ülkede yaşamak şarttır.", "pro": ["Günlük hayatta sürekli konuşma pratiği yapma fırsatı verir.", "Kültürü ve deyimleri doğal ortamda öğrenmeyi sağlar.", "Dili kullanmak zorunda kalındığı için öğrenme süreci hızlanır."], "con": ["Yurt dışında yaşamak çoğu insan için çok pahalıdır.", "İnternet, filmler ve dil uygulamalarıyla evde de etkili öğrenilebilir.", "Yurt dışında da kendi ana dilini konuşan insanlarla vakit geçiren biri dili yeterince geliştiremeyebilir."]},
  {"name": "Variant 23 · Dört günlük çalışma haftası", "q11": ["Haftanın en sevdiğiniz günü hangisi?", "Hafta sonları genellikle neler yaparsınız?", "Sabah erken kalkmayı sever misiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Hafta içi çalışmak ile hafta sonu dinlenmek arasındaki farklar nelerdir?", "Daha fazla boş zamanınız olsa neler yapardınız?"], "q2": ["Çok yorulduğunuz bir dönemi anlatın.", "Bu dönemde yorgunluğunuzu nasıl yendiniz?", "Dinlenmek insanlar için neden bu kadar önemlidir?"], "topic": "Haftada dört gün çalışma uygulaması yaygınlaştırılmalıdır.", "pro": ["Çalışanlar daha fazla dinlenir, bu da verimliliği ve motivasyonu artırır.", "Aileye ve hobilere ayrılan zaman artarak yaşam kalitesi yükselir.", "Daha az yolculuk yapıldığı için trafik ve çevre kirliliği azalır."], "con": ["Bazı sektörlerde (sağlık, hizmet gibi) işlerin aksamasına neden olabilir.", "Aynı işi daha kısa sürede yapmak çalışanlar üzerinde baskı yaratabilir.", "Şirketlerin maliyeti artabilir veya üretim düşebilir."]},
  {"name": "Variant 24 · Çocuklar ve ekran süresi", "q11": ["Günde kaç saat telefonunuza bakıyorsunuz?", "Hangi oyunları ya da uygulamaları kullanmaktan hoşlanırsınız?", "Çocukken en çok hangi oyunu oynardınız?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Ekran başında vakit geçirmek ile masa oyunu oynamak arasındaki farklar nelerdir?", "Çocukluğunuzu bugünün çocuklarıyla karşılaştırırsanız neler değişti?"], "q2": ["Ailenizle birlikte vakit geçirdiğiniz özel bir günü anlatın.", "O gün neler yaptınız?", "Ebeveynler çocuklarıyla neden daha fazla vakit geçirmelidir?"], "topic": "Çocuklar için ekran süresi sınırlandırılmalıdır.", "pro": ["Uzun süre ekrana bakmak göz sağlığına ve uyku düzenine zarar verebilir.", "Çocukların oyun oynama, spor yapma ve sosyalleşme zamanını artırır.", "Teknoloji bağımlılığı riskini azaltır."], "con": ["Teknoloji çocukların eğitimi ve yeni beceriler öğrenmesi için faydalı bir araçtır.", "Çocukların çağın teknolojisine uyum sağlamasını zorlaştırabilir.", "Sınırı denetlemek ebeveynler için zor olabilir ve çocuklarla tartışma yaratabilir."]},
  {"name": "Variant 25 · Sesli kitap", "q11": ["Kitap okumayı sever misiniz?", "En son hangi kitabı okudunuz?", "Okuma alışkanlığı kazanmak için neler yapılabilir?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Kitap okumak ile sesli kitap dinlemek arasındaki farklar nelerdir?", "Siz hangisini tercih edersiniz?"], "q2": ["Bir kütüphanede ya da kitapçıda vakit geçirdiğiniz bir zamanı anlatın.", "Orada neler yaptınız?", "Kütüphaneler günümüzde hâlâ neden önemlidir?"], "topic": "Kitap okumak yerine sesli kitap dinlemek daha faydalıdır.", "pro": ["Yolda, evde ya da spor yaparken başka işlerle birlikte dinlenebilir.", "Görme güçlüğü olan ya da çok az vakti olan insanlar için kolaylık sağlar.", "Doğru telaffuzu ve vurguyu duymak dil öğrenenlere yardımcı olur."], "con": ["Dinlerken dikkat dağılabilir ve metne odaklanmak zorlaşır.", "Okumak kelime dağarcığını ve yazım becerisini daha çok geliştirir.", "Hayal gücünü kullanma ve kendi hızında okuma imkânı azalır."]},
  {"name": "Variant 26 · Büyük şehir ve küçük kasaba", "q11": ["Şehirde mi yoksa köyde mi yaşamak istersiniz?", "Komşularınızı tanır mısınız?", "Mahallenizde en sevdiğiniz yer neresi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Büyük şehirde yaşamanın küçük bir kasabada yaşamaya göre avantajları nelerdir?", "Siz hangisinde yaşamak istersiniz?"], "q2": ["Yeni bir şehre ya da yeni bir eve taşındığınız bir zamanı anlatın.", "Yeni yerde karşılaştığınız zorluklar nelerdi?", "İnsanlar neden doğdukları yeri bırakıp başka şehirlere göç eder?"], "topic": "Büyük şehirlerde yaşamak küçük kasabalarda yaşamaktan daha iyidir.", "pro": ["Daha fazla iş, eğitim ve sağlık imkânı sunar.", "Kültürel ve sosyal etkinlikler ile eğlence seçenekleri daha çoktur.", "Toplu taşıma ve alışveriş gibi hizmetlere ulaşmak daha kolaydır."], "con": ["Hava kirliliği, trafik ve gürültü yaşam kalitesini düşürür.", "Yaşam masrafları, özellikle kira ve ulaşım, çok daha yüksektir.", "Küçük yerlerdeki gibi samimi komşuluk ilişkileri daha azdır."]},
  {"name": "Variant 27 · Nakit para", "q11": ["Alışverişte genellikle nasıl ödeme yaparsınız?", "Cüzdanınızda her zaman nakit para taşır mısınız?", "Para biriktirmeyi sever misiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Nakit ile kartla ödeme yapmanın avantajları nelerdir?", "Siz hangi yöntemi daha çok kullanıyorsunuz?"], "q2": ["Para konusunda yaşadığınız bir sıkıntıyı ya da şaşırtıcı bir olayı anlatın.", "O durumdan ne öğrendiniz?", "İnsanlar için paranın doğru yönetilmesi neden önemlidir?"], "topic": "Nakit para kullanımı tamamen kaldırılmalıdır.", "pro": ["Kartla ve telefonla ödeme daha hızlı ve pratiktir.", "Para basımının ve taşınmasının maliyetini azaltır.", "Kara para ve vergi kaçırma gibi suçların izini sürmeyi kolaylaştırır."], "con": ["İnternet ya da elektrik kesildiğinde ödeme yapmak imkânsız hâle gelebilir.", "Yaşlılar ve banka hesabı olmayanlar için zorluk yaratır.", "Bütün harcamaların kayıt altına alınması kişisel mahremiyeti zedeler."]},
  {"name": "Variant 28 · Meslek okulları", "q11": ["Büyüyünce ne olmak istiyordunuz?", "Şu an ne iş yapıyorsunuz ya da ne okuyorsunuz?", "Gelecekte hangi mesleği yapmak istersiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Üniversitede okumak ile bir meslek öğrenmek arasındaki farklar nelerdir?", "Siz hangi yolu seçerdiniz?"], "q2": ["Bir iş görüşmesine ya da sınava girdiğiniz bir zamanı anlatın.", "O sırada neler hissettiniz?", "Bir mesleği seçerken nelere dikkat etmek gerekir?"], "topic": "Gençler üniversite yerine meslek okullarını tercih etmelidir.", "pro": ["Daha kısa sürede bir meslek sahibi olunur ve çalışmaya hemen başlanır.", "Uygulamalı eğitim sayesinde iş hayatına daha hazır olunur.", "Nitelikli teknik eleman ihtiyacı olan birçok alanda iş bulma şansı yüksektir."], "con": ["Üniversite eğitimi daha geniş bilgi ve farklı kariyer seçenekleri sunar.", "Bazı mesleklerde yükselmek için üniversite diploması şarttır.", "Gençler çok erken yaşta alanlarını seçmek zorunda kalabilir."]},
  {"name": "Variant 29 · Plastik poşet", "q11": ["Çevreyi korumak için neler yapıyorsunuz?", "Çöplerinizi ayırır mısınız?", "Doğada vakit geçirmeyi sever misiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Kirli ve temiz bir çevrenin insan hayatına etkileri nelerdir?", "Çevreyi korumak için siz neler yapabilirsiniz?"], "q2": ["Çevre için bir etkinliğe katıldığınız bir zamanı anlatın.", "Bu etkinlik size ne hissettirdi?", "Çevre sorunlarını çözmek için herkesin neler yapması gerekir?"], "topic": "Plastik poşet kullanımı tamamen yasaklanmalıdır.", "pro": ["Doğada yüzlerce yıl yok olmadığı için çevre kirliliğini azaltır.", "Deniz canlılarının plastik atıklar yüzünden zarar görmesini önler.", "İnsanları bez çanta gibi tekrar kullanılabilir ürünlere alıştırır."], "con": ["Alternatif poşetler (kâğıt, bez) üretilirken de çevreye zarar verilebilir.", "Plastik poşet üreten sektörde çalışanların işini etkiler.", "Alışveriş yaparken tüketiciler için ek maliyet ve zorluk yaratabilir."]},
  {"name": "Variant 30 · Öğrenci ve part-time iş", "q11": ["Şu anda çalışıyor musunuz?", "İlk maaşınızla ne yapmak isterdiniz?", "Boş zamanlarınızda ek gelir için neler yapabilirsiniz?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Öğrenciyken çalışmanın ve sadece ders çalışmanın avantajları nelerdir?", "Siz hangisini tercih ederdiniz?"], "q2": ["Sorumluluk almak zorunda kaldığınız bir zamanı anlatın.", "Bu sorumluluk sizi nasıl değiştirdi?", "Gençlerin erken yaşta sorumluluk alması neden önemlidir?"], "topic": "Üniversite öğrencileri okurken yarı zamanlı çalışmalıdır.", "pro": ["İş deneyimi kazandırarak mezuniyet sonrası iş bulmayı kolaylaştırır.", "Öğrencilerin kendi harçlığını kazanarak ailesine bağımlılığını azaltır.", "Sorumluluk ve zaman yönetimi gibi önemli becerileri geliştirir."], "con": ["Çalışmak derslere ayrılan zamanı ve akademik başarıyı azaltabilir.", "Öğrencinin dinlenme ve sosyal hayatı için vakit kalmayabilir.", "Düşük ücretli ve uzun saatli işlerde öğrenciler sömürülebilir."]},
  {"name": "Variant 31 · Yurt içi ve yurt dışı tatil", "q11": ["Tatil için en sevdiğiniz mevsim hangisi?", "Tatilde nerede kalmayı tercih edersiniz?", "Tatilde yanınıza mutlaka alacağınız şey nedir?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Yurt dışında tatil yapmak ile yurt içinde tatil yapmak arasındaki farklar nelerdir?", "Gelecek tatilinizi nerede geçirmek istersiniz?"], "q2": ["Bir tatilde başınıza gelen beklenmedik bir olayı anlatın.", "Bu olay tatilinizi nasıl etkiledi?", "Tatil planı yaparken nelere dikkat etmek gerekir?"], "topic": "Tatil için yurt dışına gitmek yurt içinde kalmaktan daha iyidir.", "pro": ["Farklı kültürleri, dilleri ve yemekleri tanıma fırsatı sunar.", "Yeni deneyimler ve anılar edinmeyi, ufku genişletmeyi sağlar.", "Bazı ülkelerde aynı bütçeyle daha uygun tatil seçenekleri bulunabilir."], "con": ["Yurt dışı tatil bilet, vize ve konaklama nedeniyle çok daha pahalı olabilir.", "Dil engeli ve yabancı bir ortamda yaşanan sorunlar tatilin keyfini azaltabilir.", "Kendi ülkemizde de görülecek birçok güzel yer vardır ve yerel turizme destek olunur."]},
  {"name": "Variant 32 · Apartmanda evcil hayvan", "q11": ["Apartmanda mı yoksa müstakil evde mi yaşıyorsunuz?", "Komşularınızla ilişkiniz nasıl?", "Evinizde en çok vakit geçirdiğiniz oda neresi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Apartmanda ve bahçeli evde hayvan beslemenin farkları nelerdir?", "Sizce evcil hayvan beslemek için hangi ev daha uygundur?"], "q2": ["Komşunuzla yaşadığınız ilginç ya da zor bir olayı anlatın.", "Bu durumu nasıl çözdünüz?", "İyi komşuluk ilişkileri neden önemlidir?"], "topic": "Apartmanlarda evcil hayvan beslemek yasaklanmalıdır.", "pro": ["Gürültü, koku ve temizlik sorunları komşular arasında huzursuzluk yaratabilir.", "Alerjisi olan ya da hayvanlardan korkan komşuların rahatsız olmasını önler.", "Dar alanda yaşayan hayvanların yeterince hareket edememesini engeller."], "con": ["Evcil hayvanlar insanlara arkadaşlık eder ve yalnızlığı azaltır.", "Yasak, hayvanların terk edilmesine ve sokaklara bırakılmasına yol açabilir.", "Sorumlu sahiplerle birlikte hayvanlar da apartman hayatında rahat yaşayabilir."]},
  {"name": "Variant 33 · Markalı ürünler", "q11": ["Yeni bir şey almadan önce araştırma yapar mısınız?", "Arkadaşlarınızın tavsiyelerine ne kadar güvenirsiniz?", "Son zamanlarda aldığınız en güzel şey neydi?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Yeni ürün ile ikinci el ürün almanın avantajları nelerdir?", "Siz hangisinden alışveriş yapmayı tercih edersiniz?"], "q2": ["İndirim döneminde alışveriş yaptığınız bir günü anlatın.", "O gün neler satın aldınız ve neler hissettiniz?", "İnsanlar neden ihtiyaçları olmayan şeyleri satın alır?"], "topic": "Markalı ürünler almak paraya değer.", "pro": ["Genellikle daha kaliteli, dayanıklı ve uzun ömürlüdür.", "Satış sonrası destek ve garanti gibi güvenceler sunar.", "Kullanıcıya güven verir ve ürünün kaynağı bilinir."], "con": ["Fiyatın büyük bir kısmı markaya ve reklama ödenir, aynı kalitede daha ucuz ürünler vardır.", "Marka düşkünlüğü insanları gereksiz harcamaya yöneltebilir.", "Markalı ürünler statü göstergesine dönüşerek gösteriş ve eşitsizlik yaratabilir."]},
  {"name": "Variant 34 · Aileden ayrı yaşamak", "q11": ["Kaç kişilik bir ailede büyüdünüz?", "Ailenizle ne sıklıkla görüşürsünüz?", "Evde yemekleri genellikle kim hazırlar?"], "q12": ["Bu fotoğraflarda neler görüyorsunuz?", "Aileyle birlikte yaşamak ile tek başına yaşamak arasındaki farklar nelerdir?", "Siz hangisini tercih edersiniz?"], "q2": ["Ailenizle zor bir dönemi birlikte atlattığınız bir zamanı anlatın.", "Bu dönem ailenizi nasıl etkiledi?", "Aile üyelerinin birbirini desteklemesi neden önemlidir?"], "topic": "Üniversite öğrencileri ailelerinden ayrı yaşamalıdır.", "pro": ["Öğrenci kendi kararlarını alarak özgüven ve sorumluluk kazanır.", "Ev işleri ve bütçe yönetimi gibi hayat becerilerini öğrenir.", "Yeni insanlar ve çevreler tanıyarak sosyal hayatını geliştirir."], "con": ["Ev kirası ve yaşam giderleri aileler için ağır bir mali yük olabilir.", "Aileden uzakta olmak yalnızlık ve duygusal zorluk yaratabilir.", "Ailenin yanında yaşamak daha güvenli, sağlıklı ve düzenli olabilir."]},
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

/* Saqlangan imtihonlar: IndexedDB'da (katta hajm, rasmlar sig'adi).
   IndexedDB ishlamasa, zaxira sifatida localStorage ishlatiladi. */
let savedCache = {};   // { nom: shablon }
let useIdb = true;
let idbPromise = null;

function openExamDb() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('no idb')); return; }
    const req = indexedDB.open('konusma-db', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('exams', { keyPath: 'name' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('idb error'));
    req.onblocked = () => reject(new Error('idb blocked'));
  });
  return idbPromise;
}

function idbRun(mode, fn) {
  return openExamDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction('exams', mode);
    const request = fn(tx.objectStore('exams'));
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
  }));
}

function lsLoad() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_EXAMS_KEY)) || {};
  } catch (err) {
    return {};
  }
}

function loadSavedExamsMap() {
  return savedCache;
}

function getExamByName(name) {
  return savedCache[name] || PRESET_MAP[name] || null;
}

async function initSavedExams() {
  try {
    const rows = await idbRun('readonly', (s) => s.getAll());
    savedCache = {};
    (rows || []).forEach((r) => { savedCache[r.name] = r.data; });
    useIdb = true;
    // Eski localStorage'dagi imtihonlarni IndexedDB'ga ko'chiramiz va joyni bo'shatamiz
    const old = lsLoad();
    const names = Object.keys(old);
    if (names.length) {
      for (const n of names) {
        if (!savedCache[n]) {
          await idbRun('readwrite', (s) => s.put({ name: n, data: old[n] }));
          savedCache[n] = old[n];
        }
      }
      try { localStorage.removeItem(SAVED_EXAMS_KEY); } catch (err) { /* e'tiborsiz */ }
    }
  } catch (err) {
    useIdb = false;
    savedCache = lsLoad();
  }
  refreshSavedExamsSelect();
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (err) { /* e'tiborsiz */ }
}

const STORAGE_FULL_MSG = "Saqlab bo'lmadi — brauzer xotirasi to'lgan. Kerak bo'lmagan saqlangan imtihonlarni o'chiring yoki \"Namunani saqlash (JSON)\" orqali faylga saqlang.";

async function storeSaveExam(name, data) {
  try {
    if (useIdb) {
      await idbRun('readwrite', (s) => s.put({ name, data }));
    } else {
      const m = lsLoad();
      m[name] = data;
      localStorage.setItem(SAVED_EXAMS_KEY, JSON.stringify(m));
    }
    savedCache[name] = data;
    return true;
  } catch (err) {
    alert(STORAGE_FULL_MSG);
    return false;
  }
}

async function storeDeleteExam(name) {
  try {
    if (useIdb) {
      await idbRun('readwrite', (s) => s.delete(name));
    } else {
      const m = lsLoad();
      delete m[name];
      localStorage.setItem(SAVED_EXAMS_KEY, JSON.stringify(m));
    }
    delete savedCache[name];
    return true;
  } catch (err) {
    alert("O'chirib bo'lmadi. Sahifani yangilab, qayta urinib ko'ring.");
    return false;
  }
}

function refreshSavedExamsSelect(selectName) {
  const saved = Object.keys(savedCache).sort((a, b) => a.localeCompare(b, 'uz'));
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
initSavedExams();

el.saveExamBtn.addEventListener('click', async () => {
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
  if (await storeSaveExam(trimmed, collectTemplateData())) {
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

el.deleteSavedExamBtn.addEventListener('click', async () => {
  const name = el.savedExamsSelect.value;
  if (!name) return;
  if (PRESET_MAP[name] && !savedCache[name]) {
    alert("Bu tayyor variant — uni o'chirib bo'lmaydi. O'zingiz saqlagan imtihonlarni o'chirish mumkin.");
    return;
  }
  const sure = confirm(`"${name}" nomli saqlangan imtihonni o'chirasizmi?`);
  if (!sure) return;
  if (await storeDeleteExam(name)) refreshSavedExamsSelect();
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
      if (r.status === 502) {
        const d = await r.json().catch(() => ({}));
        if (d.error === 'bad_server_key') throw fatalError("Serverdagi API kalit noto'g'ri yoki eskirgan. Railway → Variables bo'limida kalitni tekshiring (Gemini kaliti AIza… yoki AQ… bilan, Anthropic kaliti sk-ant… bilan boshlanadi).");
        if (d.error === 'quota') throw fatalError(QUOTA_ERR);
        if (d.error === 'no_credit') throw fatalError("Anthropic hisobida mablag' yetarli emas. console.anthropic.com → Billing bo'limida hisobni to'ldiring.");
        throw fatalError("Baholash xizmati javob bermadi. Birozdan keyin qayta urinib ko'ring.");
      }
      if (r.status === 501) state.serverNoKey = true;
      // 404/405/501 — serverda baholash yo'q, to'g'ridan-to'g'ri rejimga o'tamiz
    } catch (err) {
      if (err.fatal) throw err;
    }
  }

  // 2) To'g'ridan-to'g'ri (mustaqil versiya): foydalanuvchining o'z API kaliti bilan
  const key = (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  if (!key) {
    const e = new Error('need_key');
    e.code = 'need_key';
    throw e;
  }
  const userContent = JSON.stringify({ sections });
  return key.startsWith('sk-ant') ? callAnthropicDirect(key, userContent) : callGeminiDirect(key, userContent);
}

function badKeyError() {
  localStorage.removeItem(API_KEY_STORAGE);
  const e = new Error('need_key');
  e.code = 'need_key';
  e.badKey = true;
  return e;
}

const NET_ERR = "Internetga ulanib bo'lmadi. Ulanishni tekshirib, qayta urinib ko'ring.";
const NO_CREDIT_ERR = "Anthropic hisobida mablag' yetarli emas. console.anthropic.com → Billing bo'limida hisobni to'ldiring.";
const QUOTA_ERR = "Bepul kvota hozircha tugadi. Birozdan keyin (yoki ertaga) qayta urinib ko'ring.";

async function callAnthropicDirect(key, userContent) {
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
        messages: [{ role: 'user', content: userContent }],
      }),
    });
  } catch (err) {
    throw fatalError(NET_ERR);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) throw badKeyError();
    const apiMsg = (data.error && data.error.message) || '';
    if (/credit balance/i.test(apiMsg)) throw fatalError(NO_CREDIT_ERR);
    if (r.status === 429) throw fatalError(QUOTA_ERR);
    throw fatalError(apiMsg || 'Baholashda xatolik yuz berdi.');
  }
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function callGeminiDirect(key, userContent) {
  const models = [CONFIG.geminiModel, 'gemini-3.5-flash-lite'];
  let last = 'Baholashda xatolik yuz berdi.';
  for (const model of models) {
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: KONUSMA_SCORING_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userContent }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 8192 },
        }),
      });
    } catch (err) {
      throw fatalError(NET_ERR);
    }
    const data = await r.json().catch(() => ({}));
    if (r.ok) {
      const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const text = parts.map((p) => p.text || '').join('');
      if (text) return text;
      continue;
    }
    const msg = (data.error && data.error.message) || '';
    if (r.status === 401 || r.status === 403 || (r.status === 400 && /API key/i.test(msg))) throw badKeyError();
    if (r.status === 429) { last = QUOTA_ERR; continue; }
    last = msg || last;
  }
  throw fatalError(last);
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

function renderScoreButton() {
  el.scoreBox.innerHTML =
    '<p class="score-status">Javoblar yozib olindi. Ovozli yozuvlarni tinglab chiqishingiz yoki avtomatik baholashni ishga tushirishingiz mumkin.</p>' +
    '<div class="score-key-row"><button type="button" class="btn-primary" id="startScoreBtn">Baholash (75 ball) \u2192</button></div>' +
    '<p class="score-hint">Baholash internet va API kvotasidan foydalanadi, shuning uchun faqat siz bosganingizda ishlaydi. \u201cYangi imtihon\u201d bosishdan oldin baholab oling.</p>';
  document.getElementById('startScoreBtn').addEventListener('click', runScoring);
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
    '<p class="score-status">Avtomatik baholash uchun API kalit kerak: Google Gemini (bepul kvota bor) yoki Anthropic (sk-ant-… bilan boshlanadi).</p>' +
    '<div class="score-key-row"><input type="password" id="apiKeyInput" placeholder="Gemini yoki sk-ant-... kaliti" autocomplete="off">' +
    '<button type="button" class="btn-primary-sm" id="saveKeyBtn">Saqlash va baholash</button></div>' +
    (state.serverNoKey ? '<p class="score-hint"><strong>Serverda API kalit topilmadi.</strong> Sayt egasi Railway → Variables bo\u2018limiga kalitni qo\u2018shsa, bu oyna chiqmaydi va hamma uchun ball o\u2018zi hisoblanadi.</p>' : '') +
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
  if (CONFIG.autoScore) runScoring();
  else renderScoreButton();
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
  const spoken = buildScoringSections().filter((s) => s.transcript.trim());
  if (spoken.length) {
    zip.file('matnlar.txt', spoken.map((s) => `== ${s.label} ==\n${s.transcript}\n`).join('\n'));
  }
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