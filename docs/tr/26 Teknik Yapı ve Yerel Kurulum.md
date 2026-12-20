---
type: reference
tags: [han, tr, development]
---

# HAN yerelde nasıl çalıştırılır?

Depo kökünde Node.js 22 ve npm ile aşağıdaki komutları çalıştırın. Var olan geliştirme ortamında bağımlılıklar hazırsa doğrudan `npm run dev` ile başlayabilirsiniz.

```sh
npm ci
npm run dev
```

İlk açılışta hazırlık betiği model paketlerini GitHub Releases üzerinden alıp dosya özetlerini doğrular. Ağ, disk alanı ve `tar` gerekir. Terminalde yazan Vite adresini açın. Çalışma alanı olarak `docs` seçin. Geliştirme adresi ve portu değişirse tarayıcı başka bir yerel depo görür.

## Bir notun yolu

React arayüzü ve CodeMirror editörü taslağı tutar. Depolama katmanı yazıyı tarayıcı veritabanına, izin verilen klasöre veya masaüstündeki dosya sistemine aktarır. Rust ile yazılmış `han-core` web'de WebAssembly olarak görev ve karar ayrıştırma gibi işleri yapar. Çalışma alanı indeksi dosya bilgilerini tutar. Sözcük araması ve isteğe bağlı embedding işlemleri web worker kullanır.

## Değişiklikleri doğrulama

`npm test` birim testlerini, `npm run lint` kod denetimini, `npx tsc -b` tip denetimini çalıştırır. `npm run build` web paketini ve WASM'ı oluşturur. Rust ve `wasm-pack` kurulu olmalıdır. `src/services/ai` altında arama ve model akışını, `src/store/ai` altında sohbet saklama kodunu inceleyebilirsiniz.

---

[[00 Buradan Başla]]  ·  [[01 HAN Nedir]]  ·  [[15 Arama Modelleri ve İndeksleme]]  ·  [[25 Wiki Doğrulama Rehberi]]
