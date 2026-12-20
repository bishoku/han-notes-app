---
type: guide
tags: [han, tr, backup]
---

# Yerel Git, GitHub ve Bitbucket yedekleri nasıl çalışır?

**Geçmiş ve yedekleme** ayarları açık çalışma alanı için geçerlidir. Yerel sürüm geçmişi Git kurulmadan da çalışır. Yerel Git seçeneği desteklenen yerel klasörde mevcut depoya bağlanır veya onayla yeni depo oluşturur. HAN yerel commit işlemlerini `han-snapshots` dalına yazar. Yazar adı ve e-postayı kontrol edin, ayarları kaydedin ve **Commit önizle** ile başlayın.

## GitHub veya Bitbucket Data Center özel deposuna yedekleme

1. Özel bir depo ve **mevcut bir dal** hazırlayın. İlk yedekte hedefteki `HAN/` dizini boş olmalıdır. Her çalışma alanına ayrı hedef ayırın.
2. **Tek yönlü uzak yedekleme** altında GitHub.com veya Bitbucket Data Center seçin. HTTPS klon adresi biçimleri `https://github.com/ekip/depo.git` ve `https://sunucu/scm/PROJE/depo.git` şeklindedir.
3. Dalı ve depoya gerekli okuma/yazma yetkisi olan kişisel erişim anahtarını (PAT) girin. Anahtarı URL'ye yazmayın. **Bağlantıyı dene** ile özel depoyu ve dalı kontrol edin. Bitbucket sunucusunda tarayıcıya uygun CORS izni gerekebilir.
4. **Ekleri dahil et** tercihini kontrol edin. Ayarları kaydedin. **Yedeklemeyi önizle** ile dosyaları ve silmeleri inceleyin. İlk yedeği elle onaylayın. Ardından gerekirse otomatik yedeklemeyi açın.

## Uzak yedek neleri kapsar?

Markdown dosyaları ve seçilirse `.attachments` ile `_assets` altındaki desteklenen ekler uzak depoda **HAN/** altına **şifrelenmeden** yazılır. Sohbetler, anahtarlar ve vektör indeksi bu kopyanın parçası değildir. Uzak değişiklikler otomatik olarak geri çekilmez. Dal değişti uyarısında hedefi inceleyip yeniden önizleyin. Silmeler için elle onay gerekir.

---

[[00 Buradan Başla]]  ·  [[19 Not Geçmişi ve Kurtarma]]  ·  [[21 Cihazlar Arası P2P Eşitleme]]  ·  [[22 Gizlilik ve Ağ Erişimi]]
