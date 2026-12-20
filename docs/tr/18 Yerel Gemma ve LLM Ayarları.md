---
type: guide
tags: [han, tr, llm]
---

# HAN'ı LM Studio ve Gemma'ya nasıl bağlarım?

**LM Studio** içinde bir sohbet modeli yükleyip yerel API sunucusunu başlatın. Örneğin bu wikiyle sınanan kurulumda Gemma 4 12B QAT kullanıldı. Model kimliğini kendi sunucunuzdaki listeden doğrulayın. Başka bir model veya bilgisayarda adı farklı olabilir.

1. HAN'da **Ayarlar → Entegrasyonlar & AI** bölümünde sohbeti açın.
2. Önce **Özel / OpenAI Uyumlu** sağlayıcıyı seçin. Hazır gelen uzak URL'yi değiştirin.
3. Yerel sunucu 1234 portundaysa **API Endpoint URL** alanına `http://127.0.0.1:1234/v1`, **Model Adı** alanına `google/gemma-4-12b-qat` girin.
4. Kimlik doğrulaması kapalıysa anahtarı boş bırakın. **Bağlantıyı Test Et** ile deneyin. Genel sohbette “Pazartesiden iki gün sonrası hangi gün?” sorusuyla başlayın.

## Diğer sağlayıcılar ve bağlantı sorunları

Ollama seçeneği varsayılan olarak `http://localhost:11434` kullanır. Ollama model adını girin. OpenAI, OpenRouter, Gemini veya Anthropic için ilgili sağlayıcıyı seçip kendi model adınızı ve anahtarınızı girin. Özel uçlarda servis OpenAI sohbet biçimini desteklemelidir.

`127.0.0.1` tarayıcının çalıştığı cihazdır. Telefondaki adres dizüstünüze bağlanmaz. Yerel ağ izni, CORS, sunucu portu ve modelin yüklü olduğunu kontrol edin. Anahtarı sohbet mesajı olarak göndermeyin. Model bağlantı testi başarılı olsa bile araç desteği ayrı bir özelliktir.

---

[[00 Buradan Başla]]  ·  [[15 Arama Modelleri ve İndeksleme]]  ·  [[16 HAN Asistanı ve Sohbetler]]  ·  [[17 RAG ve Model Araçları]]
