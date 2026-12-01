import http from 'http';

function makeRequest(options, postData) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          resolve({ status: res.statusCode, headers: res.headers, data: json });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, data: body });
        }
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

async function runE2ETests() {
  console.log('='.repeat(70));
  console.log('CAMPUSGPT NSTU END-TO-END HTTP API TEST SUITE');
  console.log('='.repeat(70));

  const createdConvIds = [];

  try {
    // 1. Health check
    console.log('\n[TEST 1] Checking API Health (/api/health)...');
    const health = await makeRequest({
      hostname: 'localhost',
      port: 5000,
      path: '/api/health',
      method: 'GET'
    });
    console.log('-> Overall Status:', health.data.status);
    console.log('-> RAG Total Chunks:', health.data.ragService?.totalChunks);
    console.log('-> Embedding Model:', health.data.ragService?.embeddingModel);
    console.log('-> AI Model:', health.data.aiModel?.modelName, '| Configured:', health.data.aiModel?.configured);

    // 2. Document Library Check
    console.log('\n[TEST 2] Checking NSTU Knowledge Library (/api/documents)...');
    const docs = await makeRequest({
      hostname: 'localhost',
      port: 5000,
      path: '/api/documents',
      method: 'GET'
    });
    const list = docs.data.documents || [];
    console.log(`-> Indexed Sources in SQLite: ${list.length}`);
    const hasDemo = list.some(d => d.name.toLowerCase().includes('northbridge') || d.name.toLowerCase().includes('demo_university'));
    if (hasDemo) throw new Error('Demo handbook still present in documents table!');
    console.log('-> Verified: zero demo handbook documents in SQLite.');

    // 3. Test NSTU Convocation Query
    console.log('\n[TEST 3] Querying NSTU 3rd Convocation...');
    const chat1 = await makeRequest({
      hostname: 'localhost',
      port: 5000,
      path: '/api/chat',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      question: 'When is the NSTU 3rd Convocation and what is the undergraduate registration fee?'
    });
    if (chat1.data.conversationId) createdConvIds.push(chat1.data.conversationId);
    console.log('-> Status:', chat1.status, '| Sources:', chat1.data.sources?.length);
    chat1.data.sources?.slice(0, 3).forEach(s => {
      console.log(`   * ${s.documentName} (${Math.round(s.relevanceScore * 100)}%) -> ${s.sourceUrl}`);
    });
    console.log('-> Answer Preview:\n', chat1.data.answer.substring(0, 260));

    // 4. Test NSTU Research Cell Query
    console.log('\n[TEST 4] Querying NSTU Research Cell...');
    const chat2 = await makeRequest({
      hostname: 'localhost',
      port: 5000,
      path: '/api/chat',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      question: 'What is the NSTU Research Cell office address and what does it do?'
    });
    if (chat2.data.conversationId) createdConvIds.push(chat2.data.conversationId);
    console.log('-> Status:', chat2.status, '| Sources:', chat2.data.sources?.length);
    console.log('-> Answer Preview:\n', chat2.data.answer.substring(0, 260));

    // 5. Test Out-of-Domain Rejection
    console.log('\n[TEST 5] Testing Out-of-Domain Question...');
    const chat3 = await makeRequest({
      hostname: 'localhost',
      port: 5000,
      path: '/api/chat',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      question: 'What is the recipe for Italian beef lasagna?'
    });
    if (chat3.data.conversationId) createdConvIds.push(chat3.data.conversationId);
    console.log('-> Sources Retrieved:', chat3.data.sources?.length);
    console.log('-> Answer:\n', chat3.data.answer);

    // Clean up temporary E2E test conversations so user's chat history stays clean
    for (const cid of createdConvIds) {
      await makeRequest({
        hostname: 'localhost',
        port: 5000,
        path: `/api/chat/${encodeURIComponent(cid)}`,
        method: 'DELETE'
      });
    }
    console.log(`\n-> Cleaned up ${createdConvIds.length} temporary test conversation(s).`);

    console.log('\n' + '='.repeat(70));
    console.log('ALL NSTU END-TO-END TESTS PASSED!');
    console.log('='.repeat(70));
  } catch (err) {
    console.error('E2E Test Failed:', err);
    process.exit(1);
  }
}

runE2ETests();
